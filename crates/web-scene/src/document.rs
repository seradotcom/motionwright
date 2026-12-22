//! Finds the head and body of an authored page without changing their text.

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Document<'a> {
    pub html_attributes: &'a str,
    pub head: &'a str,
    pub body_attributes: &'a str,
    pub body: &'a str,
}

/// Elements whose content is text for the parser, so a tag inside it is not a tag.
const RAW_TEXT: [&str; 5] = ["script", "style", "textarea", "title", "template"];

struct Tag<'a> {
    name: String,
    closing: bool,
    attributes: &'a str,
    start: usize,
    end: usize,
}

/// The next tag at or after `from`, skipping comments and the doctype.
fn next_tag(text: &str, mut from: usize) -> Option<Tag<'_>> {
    let bytes = text.as_bytes();
    loop {
        let start = from + text.get(from..)?.find('<')?;
        let rest = &text[start..];
        if let Some(comment) = rest.strip_prefix("<!--") {
            from = start + 4 + comment.find("-->")? + 3;
            continue;
        }
        let closing = rest.starts_with("</");
        let name_start = start + 1 + usize::from(closing);
        if !bytes.get(name_start).is_some_and(u8::is_ascii_alphabetic) {
            from = start + 1;
            continue;
        }
        let name_end = text[name_start..]
            .find(|character: char| character.is_whitespace() || matches!(character, '/' | '>'))
            .map_or(text.len(), |length| name_start + length);
        let mut quote = None;
        let close = bytes[name_end..].iter().position(|byte| {
            match (quote, byte) {
                (Some(open), byte) if open == *byte => quote = None,
                (None, b'"' | b'\'') => quote = Some(*byte),
                (None, b'>') => return true,
                _ => {}
            }
            false
        })?;
        return Some(Tag {
            name: text[name_start..name_end].to_ascii_lowercase(),
            closing,
            attributes: text[name_end..name_end + close]
                .trim_end_matches('/')
                .trim(),
            start,
            end: name_end + close + 1,
        });
    }
}

fn raw_text_end(text: &str, from: usize, name: &str) -> usize {
    let mut at = from;
    while let Some(tag) = text[at..].find("</").map(|offset| at + offset) {
        let end = tag + 2 + name.len();
        if text
            .get(tag + 2..end)
            .is_some_and(|found| found.eq_ignore_ascii_case(name))
        {
            return tag;
        }
        at = tag + 2;
    }
    text.len()
}

pub(crate) fn split(text: &str) -> Document<'_> {
    let mut document = Document::default();
    let mut head: Option<(usize, usize)> = None;
    let mut head_open = None;
    let mut content = None;
    let mut body_start = None;
    let mut body_end = text.len();
    let mut at = 0;
    while let Some(tag) = next_tag(text, at) {
        at = tag.end;
        match (tag.name.as_str(), tag.closing) {
            ("html", false) if body_start.is_none() => {
                document.html_attributes = tag.attributes;
                content = Some(tag.end);
            }
            ("head", false) if head_open.is_none() && body_start.is_none() => {
                head_open = Some(tag.end);
            }
            ("head", true) if head.is_none() => {
                if let Some(open) = head_open {
                    head = Some((open, tag.start));
                    content = Some(tag.end);
                }
            }
            ("body", false) if body_start.is_none() => {
                document.body_attributes = tag.attributes;
                body_start = Some(tag.end);
                if head.is_none() {
                    head = Some((head_open.or(content).unwrap_or(0), tag.start));
                }
            }
            ("body" | "html", true) => body_end = body_end.min(tag.start),
            (name, false) if RAW_TEXT.contains(&name) => {
                at = raw_text_end(text, tag.end, name);
            }
            _ => {}
        }
    }
    if let Some((start, end)) = head {
        document.head = text[start..end].trim();
    }
    let start = body_start.or(content).unwrap_or(0);
    document.body = text[start..body_end.max(start)].trim();
    if body_start.is_none() && content.is_none() {
        // A fragment: drop a leading doctype and keep everything else.
        let trimmed = document.body;
        if trimmed
            .get(..9)
            .is_some_and(|lead| lead.eq_ignore_ascii_case("<!doctype"))
        {
            document.body = trimmed.split_once('>').map_or("", |(_, rest)| rest.trim());
        }
    }
    document
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_page_keeps_its_parts_verbatim() {
        let page = split(
            "<!doctype html>\n<!-- <body> --><html lang=\"es\">\n<head><title></body></title><style>a>b{}</style></head>\
             <BODY class='a > b' data-x=\"1\"><script>const end = \"</body>\";</script><p>Hi</p></BODY></html>",
        );
        assert_eq!(page.html_attributes, "lang=\"es\"");
        assert_eq!(page.head, "<title></body></title><style>a>b{}</style>");
        assert_eq!(page.body_attributes, "class='a > b' data-x=\"1\"");
        assert_eq!(
            page.body,
            "<script>const end = \"</body>\";</script><p>Hi</p>"
        );
    }

    #[test]
    fn missing_tags_are_inferred() {
        assert_eq!(split("<p>Hi</p>").body, "<p>Hi</p>");
        assert_eq!(split("<!DOCTYPE html><p>Hi</p>").body, "<p>Hi</p>");
        let page = split("<html><style>p{}</style><body><p>Hi</p>");
        assert_eq!((page.head, page.body), ("<style>p{}</style>", "<p>Hi</p>"));
        let page = split("<head><style>p{}</style></head><p>Hi</p>");
        assert_eq!((page.head, page.body), ("<style>p{}</style>", "<p>Hi</p>"));
        assert_eq!(split(""), Document::default());
        assert_eq!(split("a < b <").body, "a < b <");
    }

    #[test]
    fn text_around_the_tags_never_panics() {
        for text in [
            "<",
            "</",
            "<!--",
            "<body",
            "<body x=\"",
            "é<body>é</body>é",
            "<script>é</scr",
        ] {
            split(text);
        }
    }
}
