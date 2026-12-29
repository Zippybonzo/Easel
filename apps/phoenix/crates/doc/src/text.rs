use crate::block::Props;
use std::ops::Range;
use std::sync::Arc;

/// A style that is simply on or off.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Mark {
    Bold,
    Italic,
    Underline,
    Strike,
    Code,
}

impl Mark {
    pub const ALL: [Mark; 5] = [
        Mark::Bold,
        Mark::Italic,
        Mark::Underline,
        Mark::Strike,
        Mark::Code,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Mark::Bold => "bold",
            Mark::Italic => "italic",
            Mark::Underline => "underline",
            Mark::Strike => "strike",
            Mark::Code => "code",
        }
    }
}

/// Everything that styles a run of text.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Marks {
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    pub code: bool,
    pub color: Option<Arc<str>>,
    pub background: Option<Arc<str>>,
    pub link: Option<Arc<str>>,
    /// Inside a comment thread.
    pub comment: bool,
}

impl Marks {
    pub fn has(&self, mark: Mark) -> bool {
        match mark {
            Mark::Bold => self.bold,
            Mark::Italic => self.italic,
            Mark::Underline => self.underline,
            Mark::Strike => self.strike,
            Mark::Code => self.code,
        }
    }

    pub fn set(&mut self, mark: Mark, on: bool) {
        match mark {
            Mark::Bold => self.bold = on,
            Mark::Italic => self.italic = on,
            Mark::Underline => self.underline = on,
            Mark::Strike => self.strike = on,
            Mark::Code => self.code = on,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Span {
    pub range: Range<usize>,
    pub marks: Marks,
}

/// Something in the line that isn't text: a mention or an inline equation. It is drawn as its
/// `label`, which is part of [`RichText::text`], and the caret steps over it whole.
#[derive(Clone, Debug, PartialEq)]
pub struct Atom {
    pub range: Range<usize>,
    pub name: Arc<str>,
    pub props: Props,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SegmentKind {
    Text,
    Break,
    Atom,
}

/// Which child of the content element a stretch of the text came from.
#[derive(Clone, Debug, PartialEq)]
pub struct Segment {
    pub range: Range<usize>,
    pub child: u32,
    pub kind: SegmentKind,
}

/// A block's line of text. Offsets everywhere are UTF-8 byte offsets into `text`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RichText {
    pub text: Arc<str>,
    pub spans: Vec<Span>,
    pub atoms: Vec<Atom>,
    pub segments: Vec<Segment>,
}

impl RichText {
    pub fn plain(text: &str) -> Self {
        let mut segments = Vec::new();
        if !text.is_empty() {
            segments.push(Segment { range: 0..text.len(), child: 0, kind: SegmentKind::Text });
        }
        Self { text: text.into(), segments, ..Self::default() }
    }

    pub fn is_empty(&self) -> bool {
        self.text.is_empty()
    }

    pub fn len(&self) -> usize {
        self.text.len()
    }

    /// The styles typing at `offset` continues: those of the text just before it, except that a
    /// link or a comment is only continued from inside.
    pub fn marks_at(&self, offset: usize) -> Marks {
        let before = self
            .spans
            .iter()
            .find(|s| s.range.start < offset && offset <= s.range.end)
            .or_else(|| self.spans.first().filter(|s| offset == s.range.start));
        let Some(span) = before else {
            return Marks::default();
        };
        let mut marks = span.marks.clone();
        if offset == span.range.end || offset == span.range.start {
            marks.link = None;
            marks.comment = false;
        }
        marks
    }

    /// Whether all the text in `range` carries `mark`. Line breaks and mentions can't, and don't
    /// count.
    pub fn all_marked(&self, range: Range<usize>, mark: Mark) -> bool {
        let shared = |a: &Range<usize>, b: &Range<usize>| {
            a.end.min(b.end).saturating_sub(a.start.max(b.start))
        };
        let (mut text, mut marked) = (0, 0);
        for segment in self.segments.iter().filter(|s| s.kind == SegmentKind::Text) {
            let part = segment.range.start.max(range.start)..segment.range.end.min(range.end);
            if part.is_empty() {
                continue;
            }
            text += part.len();
            marked += self
                .spans
                .iter()
                .filter(|span| span.marks.has(mark))
                .map(|span| shared(&span.range, &part))
                .sum::<usize>();
        }
        text > 0 && marked == text
    }

    /// Moves an offset that fell inside an atom (or a character) out to its nearer edge.
    pub fn snap(&self, offset: usize) -> usize {
        let mut offset = offset.min(self.text.len());
        for atom in &self.atoms {
            if offset > atom.range.start && offset < atom.range.end {
                let middle = (atom.range.start + atom.range.end) / 2;
                return if offset < middle {
                    atom.range.start
                } else {
                    atom.range.end
                };
            }
        }
        while !self.text.is_char_boundary(offset) {
            offset -= 1;
        }
        offset
    }
}

/// Builds a [`RichText`] from pieces in order, joining runs styled alike.
#[derive(Default)]
pub(crate) struct Builder {
    text: String,
    spans: Vec<Span>,
    atoms: Vec<Atom>,
    segments: Vec<Segment>,
}

impl Builder {
    pub fn len(&self) -> usize {
        self.text.len()
    }

    pub fn push_text(&mut self, text: &str, marks: Marks) {
        if text.is_empty() {
            return;
        }
        let start = self.text.len();
        self.text.push_str(text);
        let end = self.text.len();
        match self.spans.last_mut() {
            Some(last) if last.range.end == start && last.marks == marks => last.range.end = end,
            _ => self.spans.push(Span {
                range: start..end,
                marks,
            }),
        }
    }

    pub fn push_atom(&mut self, name: &str, props: Props) {
        let start = self.text.len();
        self.text.push_str(&atom_label(name, &props));
        self.atoms.push(Atom {
            range: start..self.text.len(),
            name: name.into(),
            props,
        });
    }

    pub fn segment(&mut self, start: usize, child: u32, kind: SegmentKind) {
        self.segments.push(Segment {
            range: start..self.text.len(),
            child,
            kind,
        });
    }

    pub fn finish(self) -> RichText {
        RichText {
            text: self.text.into(),
            spans: self.spans,
            atoms: self.atoms,
            segments: self.segments,
        }
    }
}

/// What an atom reads as. Never empty, so there is always something for the caret to pass.
fn atom_label(name: &str, props: &Props) -> String {
    let label = match name {
        "inlineEquation" => props.str("latex").to_string(),
        "mention" => {
            let label = props.str_or("label", "Untitled");
            match props.str("kind") {
                "date" => match props.str("label") {
                    "" => format!("@{}", props.str("date")),
                    label => format!("@{}", label.trim_start_matches('@')),
                },
                "page" | "link" => label.to_string(),
                _ => format!("@{}", label.trim_start_matches('@')),
            }
        }
        _ => format!("[{name}]"),
    };
    let label = label.replace('\n', " ");
    if label.is_empty() { "…".into() } else { label }
}
