use super::DocError;
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, dictionary};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use utoipa::ToSchema;

const INHERITED: [&[u8]; 4] = [b"Resources", b"MediaBox", b"CropBox", b"Rotate"];
pub const A4: (f32, f32) = (595.28, 841.89);

#[derive(Serialize, ToSchema, Debug)]
pub struct PageInfo {
    pub width: f32,
    pub height: f32,
    pub rotate: i64,
}

#[derive(Deserialize, ToSchema, Debug, Clone)]
pub struct PagePick {
    #[serde(default)]
    pub source: usize,
    pub page: u32,
    #[serde(default)]
    pub rotate: i64,
}

fn load(bytes: &[u8]) -> Result<Document, DocError> {
    let document =
        Document::load_mem(bytes).map_err(|_| DocError::new("This PDF could not be read."))?;
    if document.is_encrypted() {
        return Err(DocError::new("This PDF is password protected."));
    }
    Ok(document)
}

fn number(object: &Object) -> Option<f32> {
    match object {
        Object::Integer(value) => Some(*value as f32),
        Object::Real(value) => Some(*value),
        _ => None,
    }
}

fn flatten_inherited(document: &mut Document) {
    let pages: Vec<ObjectId> = document.get_pages().into_values().collect();
    for page_id in pages {
        let mut missing: Vec<(&[u8], Object)> = Vec::new();
        let Ok(page) = document.get_dictionary(page_id) else {
            continue;
        };
        let mut parent = page.get(b"Parent").and_then(Object::as_reference).ok();
        let mut wanted: Vec<&[u8]> = INHERITED
            .iter()
            .copied()
            .filter(|key| !page.has(key))
            .collect();
        let mut guard = 0;
        while let (Some(parent_id), false) = (parent, wanted.is_empty()) {
            guard += 1;
            if guard > 64 {
                break;
            }
            let Ok(node) = document.get_dictionary(parent_id) else {
                break;
            };
            wanted.retain(|key| match node.get(key) {
                Ok(value) => {
                    missing.push((key, value.clone()));
                    false
                }
                Err(_) => true,
            });
            parent = node.get(b"Parent").and_then(Object::as_reference).ok();
        }
        if let Ok(page) = document.get_dictionary_mut(page_id) {
            for (key, value) in missing {
                page.set(key, value);
            }
        }
    }
}

fn trim_resources(document: &mut Document, page_id: ObjectId) {
    let Ok(content) = document.get_and_decode_page_content(page_id) else {
        return;
    };
    let mut used: HashSet<(&'static [u8], Vec<u8>)> = HashSet::new();
    for operation in &content.operations {
        let category: &'static [u8] = match operation.operator.as_str() {
            "Do" => b"XObject",
            "Tf" => b"Font",
            "gs" => b"ExtGState",
            "sh" => b"Shading",
            _ => continue,
        };
        if let Some(Ok(name)) = operation.operands.first().map(Object::as_name) {
            used.insert((category, name.to_vec()));
        }
    }
    let Ok(page) = document.get_dictionary(page_id) else {
        return;
    };
    let resources = match page.get(b"Resources") {
        Ok(Object::Reference(id)) => document.get_dictionary(*id).ok().cloned(),
        Ok(Object::Dictionary(dict)) => Some(dict.clone()),
        _ => None,
    };
    let Some(mut resources) = resources else {
        return;
    };
    for category in [&b"XObject"[..], b"Font", b"ExtGState", b"Shading"] {
        let entries = match resources.get(category) {
            Ok(Object::Reference(id)) => document.get_dictionary(*id).ok().cloned(),
            Ok(Object::Dictionary(dict)) => Some(dict.clone()),
            _ => None,
        };
        let Some(entries) = entries else { continue };
        let mut kept = Dictionary::new();
        for (name, value) in entries.iter() {
            if used
                .iter()
                .any(|(kind, used_name)| *kind == category && used_name == name)
            {
                kept.set(name.clone(), value.clone());
            }
        }
        resources.set(category, Object::Dictionary(kept));
    }
    if let Ok(page) = document.get_dictionary_mut(page_id) {
        page.set("Resources", Object::Dictionary(resources));
    }
}

fn page_box(document: &Document, page: &Dictionary) -> (f32, f32) {
    let read = |key: &[u8]| -> Option<(f32, f32)> {
        let value = page.get(key).ok()?;
        let array = match value {
            Object::Reference(id) => document.get_object(*id).ok()?.as_array().ok()?.clone(),
            other => other.as_array().ok()?.clone(),
        };
        let values: Vec<f32> = array.iter().filter_map(number).collect();
        (values.len() == 4).then(|| ((values[2] - values[0]).abs(), (values[3] - values[1]).abs()))
    };
    read(b"CropBox")
        .or_else(|| read(b"MediaBox"))
        .unwrap_or((612.0, 792.0))
}

pub fn info(bytes: &[u8]) -> Result<Vec<PageInfo>, DocError> {
    let mut document = load(bytes)?;
    flatten_inherited(&mut document);
    let mut out = Vec::new();
    for page_id in document.get_pages().into_values() {
        let page = document
            .get_dictionary(page_id)
            .map_err(|_| DocError::corrupt())?;
        let (width, height) = page_box(&document, page);
        let rotate = page
            .get(b"Rotate")
            .ok()
            .and_then(|value| value.as_i64().ok())
            .unwrap_or(0)
            .rem_euclid(360);
        out.push(PageInfo {
            width,
            height,
            rotate,
        });
    }
    Ok(out)
}

pub fn assemble(sources: &[Vec<u8>], picks: &[PagePick]) -> Result<Vec<u8>, DocError> {
    if picks.is_empty() {
        return Err(DocError::new("Pick at least one page."));
    }
    let mut counts = BTreeMap::new();
    let mut expanded = Vec::with_capacity(picks.len());
    for pick in picks {
        if pick.page != 0 {
            expanded.push(pick.clone());
            continue;
        }
        let bytes = sources
            .get(pick.source)
            .ok_or_else(|| DocError::new("A page points at a file that wasn't given."))?;
        let count = match counts.get(&pick.source) {
            Some(count) => *count,
            None => {
                let count = load(bytes)?.get_pages().len() as u32;
                counts.insert(pick.source, count);
                count
            }
        };
        expanded.extend((1..=count).map(|page| PagePick {
            source: pick.source,
            page,
            rotate: pick.rotate,
        }));
    }
    let picks = expanded.as_slice();
    let mut output = Document::with_version("1.7");
    let mut next_id = 1;
    let mut page_ids: BTreeMap<(usize, u32), ObjectId> = BTreeMap::new();
    for (index, bytes) in sources.iter().enumerate() {
        if !picks.iter().any(|pick| pick.source == index) {
            continue;
        }
        let mut document = load(bytes)?;
        flatten_inherited(&mut document);
        let total = document.get_pages().len();
        let picked: HashSet<u32> = picks
            .iter()
            .filter(|pick| pick.source == index)
            .map(|pick| pick.page)
            .collect();
        if picked.len() < total {
            for (number, id) in document.get_pages() {
                if picked.contains(&number) {
                    trim_resources(&mut document, id);
                }
            }
        }
        document.renumber_objects_with(next_id);
        next_id = document.max_id + 1;
        for (number, id) in document.get_pages() {
            page_ids.insert((index, number), id);
        }
        for (id, object) in document.objects {
            match object.type_name().unwrap_or(b"") {
                b"Catalog" | b"Pages" | b"Outlines" | b"Outline" => {}
                _ => {
                    output.objects.insert(id, object);
                }
            }
        }
    }

    let pages_id = (next_id, 0);
    next_id += 1;
    let mut kids = Vec::new();
    let mut used = HashSet::new();
    for pick in picks {
        let id = *page_ids.get(&(pick.source, pick.page)).ok_or_else(|| {
            DocError::new(format!("Page {} doesn't exist in that file.", pick.page))
        })?;
        let mut page = output
            .get_dictionary(id)
            .map_err(|_| DocError::corrupt())?
            .clone();
        let rotate = page
            .get(b"Rotate")
            .ok()
            .and_then(|value| value.as_i64().ok())
            .unwrap_or(0);
        page.set("Rotate", (rotate + pick.rotate).rem_euclid(360));
        page.set("Parent", pages_id);
        let target = if used.insert(id) {
            id
        } else {
            let copy = (next_id, 0);
            next_id += 1;
            copy
        };
        output.objects.insert(target, Object::Dictionary(page));
        kids.push(Object::Reference(target));
    }

    let count = kids.len() as i64;
    output.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count }),
    );
    let catalog_id = (next_id, 0);
    output.objects.insert(
        catalog_id,
        Object::Dictionary(dictionary! { "Type" => "Catalog", "Pages" => pages_id }),
    );
    output.trailer.set("Root", catalog_id);
    output.max_id = next_id;
    output.prune_objects();
    output.renumber_objects();
    output.compress();
    save(output)
}

pub fn save(mut document: Document) -> Result<Vec<u8>, DocError> {
    let mut out = Vec::new();
    document.save_to(&mut out).map_err(DocError::write)?;
    Ok(out)
}

pub enum PageSize {
    A4,
    Image,
}

pub struct EmbeddedImage {
    pub object: Stream,
    pub mask: Option<Stream>,
    pub width: u32,
    pub height: u32,
}

pub fn embed_image(bytes: &[u8]) -> Result<EmbeddedImage, DocError> {
    use ::image::{GenericImageView, ImageFormat, ImageReader};
    let reader = ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| DocError::new("An image could not be read."))?;
    let format = reader.format();
    let image = reader
        .decode()
        .map_err(|_| DocError::new("An image could not be read."))?;
    let (width, height) = image.dimensions();
    if format == Some(ImageFormat::Jpeg) {
        let gray = image.color().channel_count() == 1;
        let object = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => width as i64,
                "Height" => height as i64,
                "ColorSpace" => if gray { "DeviceGray" } else { "DeviceRGB" },
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            bytes.to_vec(),
        );
        return Ok(EmbeddedImage {
            object,
            mask: None,
            width,
            height,
        });
    }
    let rgba = image.to_rgba8();
    let has_alpha = rgba.pixels().any(|pixel| pixel.0[3] != 255);
    let mut rgb = Vec::with_capacity((width * height * 3) as usize);
    let mut alpha = Vec::with_capacity((width * height) as usize);
    for pixel in rgba.pixels() {
        rgb.extend_from_slice(&pixel.0[..3]);
        alpha.push(pixel.0[3]);
    }
    let dict = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Image",
        "Width" => width as i64,
        "Height" => height as i64,
        "ColorSpace" => "DeviceRGB",
        "BitsPerComponent" => 8,
    };
    let mask = has_alpha.then(|| {
        let mut mask = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => width as i64,
                "Height" => height as i64,
                "ColorSpace" => "DeviceGray",
                "BitsPerComponent" => 8,
            },
            alpha,
        );
        let _ = mask.compress();
        mask
    });
    let mut object = Stream::new(dict, rgb);
    let _ = object.compress();
    Ok(EmbeddedImage {
        object,
        mask,
        width,
        height,
    })
}

pub fn add_image(document: &mut Document, mut image: EmbeddedImage) -> ObjectId {
    if let Some(mask) = image.mask {
        let mask_id = document.add_object(mask);
        image.object.dict.set("SMask", mask_id);
    }
    document.add_object(image.object)
}

pub fn images_to_pdf(images: &[Vec<u8>], size: PageSize) -> Result<Vec<u8>, DocError> {
    if images.is_empty() {
        return Err(DocError::new("Pick at least one image."));
    }
    let mut document = Document::with_version("1.7");
    let pages_id = document.new_object_id();
    let mut kids = Vec::new();
    for bytes in images {
        let image = embed_image(bytes)?;
        let (pixel_width, pixel_height) = (image.width as f32, image.height as f32);
        let image_id = add_image(&mut document, image);
        let (natural_width, natural_height) = (pixel_width * 0.75, pixel_height * 0.75);
        let (page_width, page_height, draw_width, draw_height) = match size {
            PageSize::Image => (natural_width, natural_height, natural_width, natural_height),
            PageSize::A4 => {
                let landscape = natural_width > natural_height;
                let (page_width, page_height) = if landscape { (A4.1, A4.0) } else { A4 };
                let margin = 28.35;
                let scale = ((page_width - 2.0 * margin) / natural_width)
                    .min((page_height - 2.0 * margin) / natural_height)
                    .min(1.0);
                (
                    page_width,
                    page_height,
                    natural_width * scale,
                    natural_height * scale,
                )
            }
        };
        let x = (page_width - draw_width) / 2.0;
        let y = (page_height - draw_height) / 2.0;
        let content = format!("q {draw_width:.3} 0 0 {draw_height:.3} {x:.3} {y:.3} cm /Im0 Do Q");
        let content_id = document.add_object(Stream::new(dictionary! {}, content.into_bytes()));
        let page_id = document.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), Object::Real(page_width), Object::Real(page_height)],
            "Contents" => content_id,
            "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => image_id } },
        });
        kids.push(Object::Reference(page_id));
    }
    let count = kids.len() as i64;
    document.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count }),
    );
    let catalog_id = document.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
    document.trailer.set("Root", catalog_id);
    document.compress();
    save(document)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn sample_pdf(pages: usize, width: i64) -> Vec<u8> {
        let mut document = Document::with_version("1.5");
        let pages_id = document.new_object_id();
        let font_id = document.add_object(
            dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" },
        );
        let mut kids = Vec::new();
        for page in 0..pages {
            let content = format!("BT /F1 24 Tf 72 700 Td (Page {}) Tj ET", page + 1);
            let content_id = document.add_object(Stream::new(dictionary! {}, content.into_bytes()));
            let page_id = document.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "Contents" => content_id,
            });
            kids.push(Object::Reference(page_id));
        }
        let count = kids.len() as i64;
        document.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids,
                "Count" => count,
                "MediaBox" => vec![0.into(), 0.into(), width.into(), 842.into()],
                "Resources" => dictionary! { "Font" => dictionary! { "F1" => font_id } },
            }),
        );
        let catalog_id =
            document.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        document.trailer.set("Root", catalog_id);
        save(document).unwrap()
    }

    fn page_text(bytes: &[u8]) -> Vec<String> {
        let document = Document::load_mem(bytes).unwrap();
        document
            .get_pages()
            .into_keys()
            .map(|number| {
                document
                    .extract_text(&[number])
                    .unwrap_or_default()
                    .trim()
                    .to_string()
            })
            .collect()
    }

    #[test]
    fn merges_reorders_rotates_and_drops_pages() {
        let first = sample_pdf(3, 595);
        let second = sample_pdf(2, 612);
        let picks = vec![
            PagePick {
                source: 1,
                page: 2,
                rotate: 0,
            },
            PagePick {
                source: 0,
                page: 1,
                rotate: 90,
            },
            PagePick {
                source: 0,
                page: 3,
                rotate: 0,
            },
            PagePick {
                source: 0,
                page: 3,
                rotate: 180,
            },
        ];
        let merged = assemble(&[first, second], &picks).unwrap();
        let pages = info(&merged).unwrap();
        assert_eq!(pages.len(), 4);
        assert_eq!(pages[0].width, 612.0);
        assert_eq!(pages[1].width, 595.0);
        assert_eq!(pages[1].rotate, 90);
        assert_eq!(pages[3].rotate, 180);
        assert_eq!(
            page_text(&merged),
            vec!["Page 2", "Page 1", "Page 3", "Page 3"]
        );
        let whole = assemble(
            &[sample_pdf(3, 595), sample_pdf(2, 612)],
            &[
                PagePick {
                    source: 1,
                    page: 0,
                    rotate: 0,
                },
                PagePick {
                    source: 0,
                    page: 0,
                    rotate: 0,
                },
            ],
        )
        .unwrap();
        assert_eq!(
            page_text(&whole),
            vec!["Page 1", "Page 2", "Page 1", "Page 2", "Page 3"]
        );
        assert!(
            assemble(
                &[sample_pdf(1, 595)],
                &[PagePick {
                    source: 0,
                    page: 2,
                    rotate: 0
                }]
            )
            .is_err()
        );
    }

    #[test]
    fn images_become_pages() {
        let mut png = Vec::new();
        ::image::RgbaImage::from_pixel(40, 20, ::image::Rgba([255, 0, 0, 128]))
            .write_to(
                &mut std::io::Cursor::new(&mut png),
                ::image::ImageFormat::Png,
            )
            .unwrap();
        let mut jpeg = Vec::new();
        ::image::RgbImage::from_pixel(10, 30, ::image::Rgb([0, 128, 255]))
            .write_to(
                &mut std::io::Cursor::new(&mut jpeg),
                ::image::ImageFormat::Jpeg,
            )
            .unwrap();
        let pdf = images_to_pdf(&[png, jpeg], PageSize::A4).unwrap();
        let pages = info(&pdf).unwrap();
        assert_eq!(pages.len(), 2);
        assert!(
            pages[0].width > pages[0].height,
            "wide image on a landscape page"
        );
        assert!(pages[1].width < pages[1].height);
        let tight = images_to_pdf(&[pdf_free_png()], PageSize::Image).unwrap();
        assert_eq!(info(&tight).unwrap()[0].width, 30.0);
    }

    fn pdf_free_png() -> Vec<u8> {
        let mut png = Vec::new();
        ::image::RgbImage::from_pixel(40, 40, ::image::Rgb([1, 2, 3]))
            .write_to(
                &mut std::io::Cursor::new(&mut png),
                ::image::ImageFormat::Png,
            )
            .unwrap();
        png
    }
}
