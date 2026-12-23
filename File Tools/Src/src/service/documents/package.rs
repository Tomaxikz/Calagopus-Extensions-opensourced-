use super::DocError;
use std::{
    collections::{HashMap, HashSet},
    io::{Cursor, Read, Write},
};
use zip::{CompressionMethod, ZipArchive, ZipWriter, write::SimpleFileOptions};

const MAX_PART_SIZE: u64 = 256 * 1024 * 1024;

pub struct Package {
    archive: ZipArchive<Cursor<Vec<u8>>>,
}

impl Package {
    pub fn open(bytes: Vec<u8>) -> Result<Self, DocError> {
        let archive = ZipArchive::new(Cursor::new(bytes)).map_err(|_| DocError::corrupt())?;
        Ok(Self { archive })
    }

    pub fn has(&self, name: &str) -> bool {
        self.archive.index_for_name(name).is_some()
    }

    pub fn office_document(&mut self, fallback: &str, missing: &str) -> Result<String, DocError> {
        if let Some(rel) = relationships(self, "")?
            .into_iter()
            .find(|rel| rel.kind.ends_with("/officeDocument"))
        {
            return Ok(rel.target);
        }
        if self.has(fallback) {
            return Ok(fallback.to_string());
        }
        Err(DocError::new(missing))
    }

    pub fn read(&mut self, name: &str) -> Result<Option<Vec<u8>>, DocError> {
        let Some(index) = self.archive.index_for_name(name) else {
            return Ok(None);
        };
        let file = self
            .archive
            .by_index(index)
            .map_err(|_| DocError::corrupt())?;
        if file.size() > MAX_PART_SIZE {
            return Err(DocError::too_large());
        }
        let mut out = Vec::with_capacity(file.size() as usize);
        file.take(MAX_PART_SIZE + 1)
            .read_to_end(&mut out)
            .map_err(|_| DocError::corrupt())?;
        if out.len() as u64 > MAX_PART_SIZE {
            return Err(DocError::too_large());
        }
        Ok(Some(out))
    }

    pub fn read_xml(&mut self, name: &str) -> Result<Option<super::xml::XmlDoc>, DocError> {
        match self.read(name)? {
            Some(bytes) => super::xml::parse(&bytes).map(Some),
            None => Ok(None),
        }
    }

    pub fn rewrite(
        &mut self,
        replace: &HashMap<String, Vec<u8>>,
        remove: &HashSet<String>,
    ) -> Result<Vec<u8>, DocError> {
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let mut written = HashSet::new();

        for index in 0..self.archive.len() {
            let name = self
                .archive
                .by_index_raw(index)
                .map_err(|_| DocError::corrupt())?
                .name()
                .to_string();
            if remove.contains(&name) || !written.insert(name.clone()) {
                continue;
            }
            if let Some(bytes) = replace.get(&name) {
                writer
                    .start_file(name.as_str(), options)
                    .map_err(DocError::write)?;
                writer.write_all(bytes).map_err(DocError::write)?;
            } else {
                let file = self
                    .archive
                    .by_index_raw(index)
                    .map_err(|_| DocError::corrupt())?;
                writer.raw_copy_file(file).map_err(DocError::write)?;
            }
        }

        for (name, bytes) in replace {
            if written.insert(name.clone()) {
                writer
                    .start_file(name.as_str(), options)
                    .map_err(DocError::write)?;
                writer.write_all(bytes).map_err(DocError::write)?;
            }
        }

        Ok(writer.finish().map_err(DocError::write)?.into_inner())
    }
}

pub fn resolve_target(base_dir: &str, target: &str) -> String {
    if let Some(absolute) = target.strip_prefix('/') {
        return absolute.to_string();
    }
    let mut parts: Vec<&str> = base_dir
        .split('/')
        .filter(|part| !part.is_empty())
        .collect();
    for part in target.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            _ => parts.push(part),
        }
    }
    parts.join("/")
}

pub struct Relationship {
    pub id: String,
    pub kind: String,
    pub target: String,
    pub external: bool,
}

pub fn relationships(package: &mut Package, part: &str) -> Result<Vec<Relationship>, DocError> {
    let dir = part.rsplit_once('/').map_or("", |(dir, _)| dir);
    let Some(doc) = package.read_xml(&rels_path(part))? else {
        return Ok(Vec::new());
    };
    Ok(doc
        .root
        .children_named("Relationship")
        .map(|rel| {
            let external = rel.attr("TargetMode") == Some("External");
            let target = rel.attr("Target").unwrap_or_default();
            Relationship {
                id: rel.attr("Id").unwrap_or_default().to_string(),
                kind: rel.attr("Type").unwrap_or_default().to_string(),
                target: if external {
                    target.to_string()
                } else {
                    resolve_target(dir, target)
                },
                external,
            }
        })
        .collect())
}

pub fn rels_path(part: &str) -> String {
    let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
    if dir.is_empty() {
        format!("_rels/{file}.rels")
    } else {
        format!("{dir}/_rels/{file}.rels")
    }
}
