use crate::block::Props;
use std::ops::Range;
use std::sync::{Arc, OnceLock};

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
    pub const ALL: [Mark; 5] =
        [Mark::Bold, Mark::Italic, Mark::Underline, Mark::Strike, Mark::Code];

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
    /// The comment threads it is part of.
    pub comments: Vec<Arc<str>>,
}

impl Marks {
    const fn plain() -> Self {
        Self {
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            code: false,
            color: None,
            background: None,
            link: None,
            comments: Vec::new(),
        }
    }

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
/// [`Label`], which is part of [`RichText::text`], and the caret steps over it whole.
#[derive(Clone, Debug, PartialEq)]
pub struct Atom {
    pub range: Range<usize>,
    /// How much of the start of it only holds room for something drawn there.
    pub room: usize,
    /// The same at its end.
    pub tail: usize,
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
            marks.comments.clear();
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

    /// The line in stretches styled alike, mentions and equations on their own.
    pub fn pieces(&self) -> impl Iterator<Item = (Range<usize>, &Marks, Option<&Atom>)> {
        static PLAIN: Marks = Marks::plain();
        let mut cuts: Vec<usize> = [0, self.len()].into();
        cuts.extend(self.spans.iter().flat_map(|s| [s.range.start, s.range.end]));
        cuts.extend(self.atoms.iter().flat_map(|a| [a.range.start, a.range.end]));
        cuts.sort_unstable();
        cuts.dedup();
        let (mut span, mut atom) = (0, 0);
        (1..cuts.len()).map(move |i| {
            let range = cuts[i - 1]..cuts[i];
            // Both lists are in order, so each is gone through once.
            while self.spans.get(span).is_some_and(|s| s.range.end <= range.start) {
                span += 1;
            }
            while self.atoms.get(atom).is_some_and(|a| a.range.end <= range.start) {
                atom += 1;
            }
            let marks = self.spans.get(span).filter(|s| s.range.start <= range.start);
            let atom = self.atoms.get(atom).filter(|a| a.range.start <= range.start);
            (range, marks.map_or(&PLAIN, |s| &s.marks), atom)
        })
    }

    /// The text of a range as someone would read it out or paste it elsewhere.
    pub fn readable(&self, range: Range<usize>) -> String {
        let mut out = String::new();
        let mut at = range.start;
        for atom in
            self.atoms.iter().filter(|a| a.range.start >= range.start && a.range.end <= range.end)
        {
            out += &self.text[at..atom.range.start];
            if atom.name.as_ref() == "inlineEquation" {
                out += &format!("${}$", atom.props.str("latex"));
            } else {
                out += &self.text[atom.range.start + atom.room..atom.range.end - atom.tail];
            }
            at = atom.range.end;
        }
        out + &self.text[at..range.end]
    }

    /// Part of it on its own, styles and mentions included.
    pub fn slice(&self, range: Range<usize>) -> Self {
        let within = |r: &Range<usize>| {
            let r = r.start.max(range.start)..r.end.min(range.end);
            (r.start < r.end).then(|| r.start - range.start..r.end - range.start)
        };
        Self {
            text: self.text[range.clone()].into(),
            spans: (self.spans.iter())
                .filter_map(|s| Some(Span { range: within(&s.range)?, marks: s.marks.clone() }))
                .collect(),
            atoms: (self.atoms.iter())
                .filter_map(|a| Some(Atom { range: within(&a.range)?, ..a.clone() }))
                .collect(),
            segments: Vec::new(),
        }
    }

    /// Moves an offset that fell inside an atom (or a character) out to its nearer edge.
    pub fn snap(&self, offset: usize) -> usize {
        let mut offset = offset.min(self.text.len());
        for atom in &self.atoms {
            if offset > atom.range.start && offset < atom.range.end {
                let middle = (atom.range.start + atom.range.end) / 2;
                return if offset < middle { atom.range.start } else { atom.range.end };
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
pub struct Builder {
    text: String,
    spans: Vec<Span>,
    atoms: Vec<Atom>,
    segments: Vec<Segment>,
}

impl Builder {
    pub(crate) fn len(&self) -> usize {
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
            _ => self.spans.push(Span { range: start..end, marks }),
        }
    }

    pub fn push_atom(&mut self, name: &str, props: Props) {
        let start = self.text.len();
        let label = label(name, &props);
        self.text.extend(std::iter::repeat_n(FILL, label.room));
        self.text.push_str(&label.text);
        self.text.extend(std::iter::repeat_n(FILL, label.tail));
        if self.text.len() == start {
            self.text.push('…');
        }
        let [room, tail] = [label.room, label.tail].map(|room| room * FILL.len_utf8());
        self.atoms.push(Atom {
            range: start..self.text.len(),
            room,
            tail,
            name: name.into(),
            props,
        });
    }

    pub fn segment(&mut self, start: usize, child: u32, kind: SegmentKind) {
        self.segments.push(Segment { range: start..self.text.len(), child, kind });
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

/// Stands in for whatever is drawn over a [`Label`]'s room. A letter, because lines never break
/// inside a word.
pub const FILL: char = 'l';

/// What an atom reads as, between room for `room` [`FILL`]s and `tail` more.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Label {
    pub room: usize,
    pub text: String,
    pub tail: usize,
}

type Labeller = fn(&str, &Props) -> Label;
static LABELLER: OnceLock<Labeller> = OnceLock::new();

/// Lets the app say how mentions and equations read: it knows today's date, what pages are called
/// now and how wide an equation comes out. The first call wins.
pub fn set_labeller(labeller: Labeller) {
    let _ = LABELLER.set(labeller);
}

fn label(name: &str, props: &Props) -> Label {
    LABELLER.get().map_or_else(|| plain_label(name, props), |labeller| labeller(name, props))
}

/// An atom's label going only by what the document says.
pub fn plain_label(name: &str, props: &Props) -> Label {
    let text = match name {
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
    Label { text: text.replace('\n', " "), ..Default::default() }
}
