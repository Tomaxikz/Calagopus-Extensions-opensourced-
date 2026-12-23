use ::image::{
    DynamicImage, ExtendedColorType, ImageEncoder, ImageFormat, ImageReader, Limits, RgbImage,
    Rgba, RgbaImage,
    codecs::{
        gif::GifEncoder,
        jpeg::JpegEncoder,
        png::PngEncoder,
        pnm::{PnmEncoder, PnmSubtype, SampleEncoding},
        webp::WebPEncoder,
    },
};
use std::io::Cursor;

pub const MAX_DIMENSION: u32 = 16384;
pub const MAX_ALLOC: u64 = 1 << 30;
pub const DEFAULT_JPEG_QUALITY: u8 = 90;

#[derive(Debug)]
pub enum CodecError {
    BadRequest(String),
    Unprocessable(String),
}

impl CodecError {
    pub fn message(&self) -> &str {
        match self {
            Self::BadRequest(message) | Self::Unprocessable(message) => message,
        }
    }
}

fn limits() -> Limits {
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(MAX_ALLOC);
    limits
}

fn open(bytes: &[u8], fallback: Option<ImageFormat>) -> Result<DynamicImage, CodecError> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| CodecError::Unprocessable("unsupported or corrupt image".into()))?;

    if reader.format().is_none() {
        match fallback {
            Some(format) => reader.set_format(format),
            None => {
                return Err(CodecError::Unprocessable(
                    "unsupported or corrupt image".into(),
                ));
            }
        }
    }

    reader.limits(limits());
    reader
        .decode()
        .map_err(|_| CodecError::Unprocessable("unsupported or corrupt image".into()))
}

fn png_bytes(image: &RgbaImage) -> Result<Vec<u8>, CodecError> {
    let mut out = Vec::new();
    PngEncoder::new(&mut out)
        .write_image(
            image.as_raw(),
            image.width(),
            image.height(),
            ExtendedColorType::Rgba8,
        )
        .map_err(|_| CodecError::Unprocessable("failed to encode image".into()))?;

    Ok(out)
}

pub fn decode_to_png(bytes: &[u8], file: &str) -> Result<(Vec<u8>, u32, u32), CodecError> {
    let image = open(bytes, ImageFormat::from_path(file).ok())?.into_rgba8();
    let (width, height) = image.dimensions();

    Ok((png_bytes(&image)?, width, height))
}

pub fn flatten_on_white(image: &RgbaImage) -> RgbImage {
    let mut out = RgbImage::new(image.width(), image.height());

    for (x, y, Rgba([r, g, b, a])) in image.enumerate_pixels() {
        let a = u32::from(*a);
        let blend = |c: u8| ((u32::from(c) * a + 255 * (255 - a) + 127) / 255) as u8;
        out.put_pixel(x, y, ::image::Rgb([blend(*r), blend(*g), blend(*b)]));
    }

    out
}

fn encode_error(_: ::image::ImageError) -> CodecError {
    CodecError::Unprocessable("failed to encode image".into())
}

fn write_as(image: RgbaImage, format: ImageFormat) -> Result<Vec<u8>, CodecError> {
    let mut out = Vec::new();
    DynamicImage::ImageRgba8(image)
        .write_to(&mut Cursor::new(&mut out), format)
        .map_err(encode_error)?;

    Ok(out)
}

pub fn encode(
    png: &[u8],
    format: &str,
    quality: Option<u8>,
) -> Result<(Vec<u8>, u32, u32), CodecError> {
    let format = format.to_ascii_lowercase();
    if !matches!(
        format.as_str(),
        "png"
            | "jpeg"
            | "jpg"
            | "webp"
            | "gif"
            | "bmp"
            | "ico"
            | "tiff"
            | "tif"
            | "tga"
            | "qoi"
            | "pnm"
            | "ppm"
    ) {
        return Err(CodecError::BadRequest("unsupported output format".into()));
    }

    let image = open(png, Some(ImageFormat::Png))?.into_rgba8();
    let (width, height) = image.dimensions();

    let bytes = match format.as_str() {
        "png" => png_bytes(&image)?,
        "jpeg" | "jpg" => {
            let rgb = flatten_on_white(&image);
            let mut out = Vec::new();
            JpegEncoder::new_with_quality(
                &mut out,
                quality.unwrap_or(DEFAULT_JPEG_QUALITY).clamp(1, 100),
            )
            .write_image(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
            .map_err(encode_error)?;
            out
        }
        "webp" => {
            let mut out = Vec::new();
            WebPEncoder::new_lossless(&mut out)
                .write_image(image.as_raw(), width, height, ExtendedColorType::Rgba8)
                .map_err(encode_error)?;
            out
        }
        "gif" => {
            let mut out = Vec::new();
            GifEncoder::new(&mut out)
                .encode_frame(::image::Frame::new(image))
                .map_err(encode_error)?;
            out
        }
        "ico" => {
            if width > 256 || height > 256 {
                return Err(CodecError::BadRequest(
                    "ICO images can be at most 256×256".into(),
                ));
            }

            write_as(image, ImageFormat::Ico)?
        }
        "bmp" => write_as(image, ImageFormat::Bmp)?,
        "tiff" | "tif" => write_as(image, ImageFormat::Tiff)?,
        "tga" => write_as(image, ImageFormat::Tga)?,
        "qoi" => write_as(image, ImageFormat::Qoi)?,
        _ => {
            let rgb = DynamicImage::ImageRgba8(image).into_rgb8();
            let mut out = Vec::new();
            PnmEncoder::new(&mut out)
                .with_subtype(PnmSubtype::Pixmap(SampleEncoding::Binary))
                .write_image(rgb.as_raw(), width, height, ExtendedColorType::Rgb8)
                .map_err(encode_error)?;
            out
        }
    };

    Ok((bytes, width, height))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(width: u32, height: u32) -> Vec<u8> {
        let image = RgbaImage::from_fn(width, height, |x, y| {
            Rgba([(x * 20) as u8, (y * 30) as u8, 128, 255])
        });
        png_bytes(&image).unwrap()
    }

    #[test]
    fn round_trips_every_format() {
        let png = sample(7, 5);

        for (format, name) in [
            ("png", "a.png"),
            ("jpeg", "a.jpg"),
            ("webp", "a.webp"),
            ("gif", "a.gif"),
            ("bmp", "a.bmp"),
            ("ico", "a.ico"),
            ("tiff", "a.tiff"),
            ("tga", "a.tga"),
            ("qoi", "a.qoi"),
            ("pnm", "a.ppm"),
        ] {
            let (bytes, width, height) = encode(&png, format, None).unwrap();
            assert_eq!((width, height), (7, 5), "{format}");

            let (decoded, width, height) = decode_to_png(&bytes, name).unwrap();
            assert_eq!((width, height), (7, 5), "{format}");
            assert!(decoded.starts_with(b"\x89PNG"), "{format}");
        }
    }

    #[test]
    fn rejects_large_ico() {
        let png = sample(257, 4);
        assert!(matches!(
            encode(&png, "ico", None),
            Err(CodecError::BadRequest(_))
        ));
    }

    #[test]
    fn rejects_unknown_format() {
        let png = sample(2, 2);
        assert!(matches!(
            encode(&png, "xyz", None),
            Err(CodecError::BadRequest(_))
        ));
    }

    #[test]
    fn rejects_garbage() {
        assert!(matches!(
            decode_to_png(b"not an image", "a.png"),
            Err(CodecError::Unprocessable(_))
        ));
    }

    #[test]
    fn jpeg_flattens_alpha_onto_white() {
        let image = RgbaImage::from_pixel(2, 2, Rgba([0, 0, 0, 0]));
        let flat = flatten_on_white(&image);
        assert_eq!(flat.get_pixel(0, 0).0, [255, 255, 255]);

        let png = png_bytes(&image).unwrap();
        let (bytes, _, _) = encode(&png, "jpeg", Some(95)).unwrap();
        let (decoded, _, _) = decode_to_png(&bytes, "a.jpg").unwrap();
        let pixel = open(&decoded, None).unwrap().into_rgba8();
        assert!(pixel.get_pixel(0, 0).0[..3].iter().all(|c| *c > 245));
    }
}
