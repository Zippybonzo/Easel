use crate::table::Table;
use crate::text::RichText;
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Arc;

pub type BlockId = Arc<str>;

macro_rules! kinds {
    ($($variant:ident => $name:literal),* $(,)?) => {
        /// What a block is. The names are the ones stored in the document
        /// (`EASEL_BLOCK_SCHEMA` in apps/web/src/lib/block-schema.ts).
        #[derive(Clone, Debug, PartialEq, Eq, Hash)]
        pub enum Kind {
            $($variant,)*
            /// A block from a newer server. Kept as it is, drawn as a placeholder.
            Unknown(Arc<str>),
        }

        impl Kind {
            pub fn from_name(name: &str) -> Self {
                match name {
                    $($name => Self::$variant,)*
                    other => Self::Unknown(other.into()),
                }
            }

            pub fn name(&self) -> &str {
                match self {
                    $(Self::$variant => $name,)*
                    Self::Unknown(name) => name,
                }
            }
        }
    };
}

kinds! {
    Paragraph => "paragraph",
    Heading => "heading",
    ToggleHeading => "toggleHeading",
    BulletListItem => "bulletListItem",
    NumberedListItem => "numberedListItem",
    CheckListItem => "checkListItem",
    ToggleListItem => "toggleListItem",
    Quote => "quote",
    Callout => "callout",
    CodeBlock => "codeBlock",
    Table => "table",
    Divider => "divider",
    PageBreak => "pageBreak",
    Image => "image",
    Video => "video",
    Audio => "audio",
    File => "file",
    Pdf => "pdf",
    Embed => "embed",
    Bookmark => "bookmark",
    Equation => "equation",
    TableOfContents => "tableOfContents",
    Breadcrumb => "breadcrumb",
    ChildPage => "childPage",
    LinkToPage => "linkToPage",
    PageEmbed => "pageEmbed",
    ChildDatabase => "childDatabase",
    LinkedDatabase => "linkedDatabase",
    LinkedBase => "linkedBase",
    Chart => "chart",
    SyncedBlock => "syncedBlock",
    Button => "button",
    FormEmbed => "formEmbed",
    Whiteboard => "whiteboard",
    Grafana => "grafana",
    Tabs => "tabs",
    Tab => "tab",
    AiBlock => "aiBlock",
    AiImage => "aiImage",
    AgentEmbed => "agentEmbed",
    ColumnList => "columnList",
    Column => "column",
    // A table's cells. They aren't blocks to anyone else, but the caret goes in them like any.
    TableCell => "tableCell",
    TableHeader => "tableHeader",
}

impl Kind {
    /// Whether the block's content is a line of text the caret can sit in.
    pub fn has_text(&self) -> bool {
        matches!(
            self,
            Self::Paragraph
                | Self::Heading
                | Self::ToggleHeading
                | Self::BulletListItem
                | Self::NumberedListItem
                | Self::CheckListItem
                | Self::ToggleListItem
                | Self::Quote
                | Self::Callout
                | Self::CodeBlock
                | Self::TableCell
                | Self::TableHeader
        )
    }

    pub fn is_cell(&self) -> bool {
        matches!(self, Self::TableCell | Self::TableHeader)
    }

    /// Code keeps its line breaks inside the text; everything else stores them as elements.
    pub fn is_code(&self) -> bool {
        matches!(self, Self::CodeBlock)
    }

    pub fn is_list_item(&self) -> bool {
        matches!(
            self,
            Self::BulletListItem
                | Self::NumberedListItem
                | Self::CheckListItem
                | Self::ToggleListItem
        )
    }
}

/// A block's attributes, as stored. A missing one means the schema's default.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Props(pub BTreeMap<String, Value>);

impl Props {
    pub fn str(&self, name: &str) -> &str {
        self.0.get(name).and_then(Value::as_str).unwrap_or("")
    }

    pub fn str_or<'a>(&'a self, name: &str, default: &'a str) -> &'a str {
        match self.str(name) {
            "" => default,
            value => value,
        }
    }

    /// Old documents hold some booleans and numbers as strings.
    pub fn bool(&self, name: &str) -> bool {
        match self.0.get(name) {
            Some(Value::Bool(value)) => *value,
            Some(Value::String(value)) => value == "true",
            _ => false,
        }
    }

    pub fn number(&self, name: &str) -> Option<f64> {
        match self.0.get(name)? {
            Value::Number(value) => value.as_f64(),
            Value::String(value) => value.parse().ok(),
            _ => None,
        }
    }

    pub fn level(&self) -> u8 {
        self.number("level").map_or(1, |n| n.clamp(1.0, 6.0) as u8)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Block {
    pub id: BlockId,
    pub kind: Kind,
    pub props: Props,
    pub text: RichText,
    pub table: Option<Arc<Table>>,
    pub children: Vec<Arc<Block>>,
}

impl Block {
    /// The same block apart from what is nested in it.
    pub fn same_line(&self, other: &Block) -> bool {
        self.id == other.id
            && self.kind == other.kind
            && self.props == other.props
            && self.text == other.text
            && self.table == other.table
    }

    /// Whether what is nested in it folds away. The web app has two sorts of toggle heading.
    pub fn is_toggle(&self) -> bool {
        match self.kind {
            Kind::ToggleListItem | Kind::ToggleHeading => true,
            Kind::Heading => self.props.bool("isToggleable"),
            _ => false,
        }
    }

    pub fn is_blank(&self) -> bool {
        self.kind == Kind::Paragraph && self.text.is_empty() && self.children.is_empty()
    }
}

