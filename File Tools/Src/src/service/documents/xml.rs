use super::DocError;
use quick_xml::{Reader, events::Event};

#[derive(Debug, Clone)]
pub enum Node {
    Element(Element),
    Text(String),
    Raw(String),
}

#[derive(Debug, Clone, Default)]
pub struct Element {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<Node>,
}

#[derive(Debug, Clone)]
pub struct XmlDoc {
    pub prolog: Vec<Node>,
    pub root: Element,
}

pub fn local_name(name: &str) -> &str {
    name.rsplit_once(':').map_or(name, |(_, local)| local)
}

impl Element {
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            ..Self::default()
        }
    }

    pub fn local(&self) -> &str {
        local_name(&self.name)
    }

    pub fn namespace_prefix(&self) -> String {
        self.name
            .split_once(':')
            .map(|(prefix, _)| format!("{prefix}:"))
            .unwrap_or_default()
    }

    pub fn is(&self, local: &str) -> bool {
        self.local() == local
    }

    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(key, _)| {
                key == name
                    || (!name.contains(':') && local_name(key) == name && !key.starts_with("xmlns"))
            })
            .map(|(_, value)| value.as_str())
    }

    pub fn set_attr(&mut self, name: &str, value: impl Into<String>) {
        let value = value.into();
        match self.attrs.iter_mut().find(|(key, _)| key == name) {
            Some(entry) => entry.1 = value,
            None => self.attrs.push((name.to_string(), value)),
        }
    }

    pub fn remove_attr(&mut self, name: &str) {
        self.attrs.retain(|(key, _)| key != name);
    }

    pub fn elements(&self) -> impl Iterator<Item = &Element> {
        self.children.iter().filter_map(|node| match node {
            Node::Element(element) => Some(element),
            _ => None,
        })
    }

    pub fn elements_mut(&mut self) -> impl Iterator<Item = &mut Element> {
        self.children.iter_mut().filter_map(|node| match node {
            Node::Element(element) => Some(element),
            _ => None,
        })
    }

    pub fn child_index(&self, predicate: impl Fn(&Element) -> bool) -> Option<usize> {
        self.children
            .iter()
            .position(|node| matches!(node, Node::Element(element) if predicate(element)))
    }

    pub fn sort_children(&mut self, order: &[&str]) {
        self.children
            .retain(|node| !matches!(node, Node::Text(text) if text.trim().is_empty()));
        self.children.sort_by_cached_key(|node| match node {
            Node::Element(element) => order
                .iter()
                .position(|name| element.is(name))
                .unwrap_or(order.len()),
            _ => order.len(),
        });
    }

    pub fn child(&self, local: &str) -> Option<&Element> {
        self.elements().find(|element| element.is(local))
    }

    pub fn child_mut(&mut self, local: &str) -> Option<&mut Element> {
        self.elements_mut().find(|element| element.is(local))
    }

    pub fn children_named<'a>(&'a self, local: &'a str) -> impl Iterator<Item = &'a Element> + 'a {
        self.elements().filter(move |element| element.is(local))
    }

    pub fn child_val(&self, local: &str) -> Option<&str> {
        self.child(local).and_then(|element| element.attr("val"))
    }

    pub fn text(&self) -> String {
        let mut out = String::new();
        self.collect_text(&mut out);
        out
    }

    fn collect_text(&self, out: &mut String) {
        for node in &self.children {
            match node {
                Node::Text(text) => out.push_str(text),
                Node::Element(element) => element.collect_text(out),
                Node::Raw(_) => {}
            }
        }
    }

    pub fn find(&self, local: &str) -> Option<&Element> {
        for element in self.elements() {
            if element.is(local) {
                return Some(element);
            }
            if let Some(found) = element.find(local) {
                return Some(found);
            }
        }
        None
    }
}

fn entity(name: &str) -> Option<char> {
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        _ => {
            let number = name.strip_prefix('#')?;
            let code = match number
                .strip_prefix('x')
                .or_else(|| number.strip_prefix('X'))
            {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => number.parse().ok()?,
            };
            char::from_u32(code)
        }
    }
}

fn push_text(stack: &mut [Element], text: &str) {
    let Some(parent) = stack.last_mut() else {
        return;
    };
    if let Some(Node::Text(existing)) = parent.children.last_mut() {
        existing.push_str(text);
    } else {
        parent.children.push(Node::Text(text.to_string()));
    }
}

fn start_element(event: &quick_xml::events::BytesStart) -> Result<Element, DocError> {
    let mut element = Element::new(event.name().as_ref().to_string());
    for attr in event.attributes().with_checks(false) {
        let attr = attr.map_err(|_| DocError::corrupt())?;
        let key = attr.key.as_ref().to_string();
        let value = attr
            .normalized_value(quick_xml::XmlVersion::Implicit1_0)
            .map_err(|_| DocError::corrupt())?
            .into_owned();
        element.attrs.push((key, value));
    }
    Ok(element)
}

pub fn parse(bytes: &[u8]) -> Result<XmlDoc, DocError> {
    let text = std::str::from_utf8(bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes))
        .map_err(|_| DocError::corrupt())?;
    let mut reader = Reader::from_str(text);
    let mut prolog = Vec::new();
    let mut stack: Vec<Element> = Vec::new();
    let mut root = None;

    loop {
        let event = reader.read_event().map_err(|_| DocError::corrupt())?;
        match event {
            Event::Start(start) => stack.push(start_element(&start)?),
            Event::Empty(start) => {
                let element = start_element(&start)?;
                match stack.last_mut() {
                    Some(parent) => parent.children.push(Node::Element(element)),
                    None => root = Some(element),
                }
            }
            Event::End(_) => {
                let element = stack.pop().ok_or_else(DocError::corrupt)?;
                match stack.last_mut() {
                    Some(parent) => parent.children.push(Node::Element(element)),
                    None => root = Some(element),
                }
            }
            Event::Text(content) => push_text(&mut stack, &content.xml10_content()),
            Event::CData(content) => push_text(&mut stack, &content),
            Event::GeneralRef(reference) => {
                let name = reference.to_string();
                if let Some(ch) = entity(&name) {
                    push_text(&mut stack, ch.encode_utf8(&mut [0; 4]));
                }
            }
            Event::Decl(decl) => prolog.push(Node::Raw(format!("<?{}?>", &*decl))),
            Event::PI(pi) => {
                let raw = format!("<?{}?>", &*pi);
                match stack.last_mut() {
                    Some(parent) => parent.children.push(Node::Raw(raw)),
                    None => prolog.push(Node::Raw(raw)),
                }
            }
            Event::Comment(comment) => {
                let raw = format!("<!--{}-->", &*comment);
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(Node::Raw(raw));
                }
            }
            Event::DocType(_) => return Err(DocError::corrupt()),
            Event::Eof => break,
        }
    }

    Ok(XmlDoc {
        prolog,
        root: root.ok_or_else(DocError::corrupt)?,
    })
}

pub fn escape_text(text: &str, out: &mut String) {
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '\r' => out.push_str("&#13;"),
            _ => out.push(ch),
        }
    }
}

fn escape_attr(text: &str, out: &mut String) {
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '"' => out.push_str("&quot;"),
            '\n' => out.push_str("&#10;"),
            '\r' => out.push_str("&#13;"),
            '\t' => out.push_str("&#9;"),
            _ => out.push(ch),
        }
    }
}

fn write_element(element: &Element, out: &mut String) {
    out.push('<');
    out.push_str(&element.name);
    for (key, value) in &element.attrs {
        out.push(' ');
        out.push_str(key);
        out.push_str("=\"");
        escape_attr(value, out);
        out.push('"');
    }
    if element.children.is_empty() {
        out.push_str("/>");
        return;
    }
    out.push('>');
    for node in &element.children {
        match node {
            Node::Element(child) => write_element(child, out),
            Node::Text(text) => escape_text(text, out),
            Node::Raw(raw) => out.push_str(raw),
        }
    }
    out.push_str("</");
    out.push_str(&element.name);
    out.push('>');
}

pub fn serialize(doc: &XmlDoc) -> Vec<u8> {
    let mut out = String::new();
    for node in &doc.prolog {
        if let Node::Raw(raw) = node {
            out.push_str(raw);
            out.push_str("\r\n");
        }
    }
    write_element(&doc.root, &mut out);
    out.into_bytes()
}
