//! Search as chips: `from:` and `to:` people, `label:`, `has:attachment`, `is:unread`. Each is an
//! ordinary condition on the Mail database, so it narrows whichever view is open.

// Some of this is for what Mail doesn't draw yet: filter chips, moving a whole conversation.
#![allow(dead_code)]

use crate::types::Info;
use gpui_kit::SharedString;
use phoenix_model::database::{Condition, Filter, FilterGroup, Id};
use serde_json::{Value, json};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Is {
    Unread,
    Read,
    Starred,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Chip {
    From { value: Arc<str>, label: Arc<str> },
    To { value: Arc<str>, label: Arc<str> },
    Label { id: Id, name: Arc<str>, color: Arc<str> },
    HasAttachment,
    Is(Is),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Operator {
    From,
    To,
    Label,
    Has,
    Is,
}

impl Operator {
    pub const ALL: [Self; 5] = [Self::From, Self::To, Self::Label, Self::Has, Self::Is];

    pub fn text(self) -> &'static str {
        match self {
            Self::From => "from:",
            Self::To => "to:",
            Self::Label => "label:",
            Self::Has => "has:",
            Self::Is => "is:",
        }
    }

    pub fn hint(self) -> &'static str {
        match self {
            Self::From => "who sent it",
            Self::To => "who it went to",
            Self::Label => "a label",
            Self::Has => "attachment",
            Self::Is => "unread, read, starred",
        }
    }
}

/// `from:emma` as the operator and what follows it.
pub fn operator(text: &str) -> Option<(Operator, &str)> {
    let text = text.trim_start();
    Operator::ALL.into_iter().find_map(|one| {
        let start = text.get(..one.text().len())?;
        let found = start.eq_ignore_ascii_case(one.text());
        found.then(|| (one, text[one.text().len()..].trim()))
    })
}

impl Chip {
    pub fn text(&self) -> SharedString {
        match self {
            Self::From { label, .. } => format!("From {label}").into(),
            Self::To { label, .. } => format!("To {label}").into(),
            Self::Label { name, .. } => name.clone().into(),
            Self::HasAttachment => "Has attachment".into(),
            Self::Is(Is::Unread) => "Unread".into(),
            Self::Is(Is::Read) => "Read".into(),
            Self::Is(Is::Starred) => "Starred".into(),
        }
    }

    /// Whether they look for the same thing, whatever they're called.
    pub fn same(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::From { value: a, .. }, Self::From { value: b, .. })
            | (Self::To { value: a, .. }, Self::To { value: b, .. })
            | (Self::Label { id: a, .. }, Self::Label { id: b, .. }) => a == b,
            _ => self == other,
        }
    }

    fn condition(&self, info: &Info) -> Option<Filter> {
        let props = &info.props;
        let state = |name: &str| info.state(name).map(|id| json!(id));
        let (property, operator, value) = match self {
            Self::From { value, .. } => (&props.from, "contains", json!(value)),
            Self::To { value, .. } => (&props.to, "contains", json!(value)),
            Self::Label { id, .. } => (&props.labels, "contains", json!(id)),
            Self::HasAttachment => (&props.attachments, "is", Value::Bool(true)),
            Self::Is(Is::Starred) => (&props.state, "contains", state("Starred")?),
            Self::Is(Is::Unread) => (&props.state, "contains", state("Unread")?),
            Self::Is(Is::Read) => (&props.state, "does_not_contain", state("Unread")?),
        };
        Some(condition(property, operator, value))
    }
}

fn condition(property: &Id, operator: &str, value: Value) -> Filter {
    Filter::Is(Condition { property: property.clone(), operator: operator.into(), value })
}

/// What narrows the open view: one inbox, one label and the search's chips.
pub fn narrowing(
    source: Option<&Id>,
    label: Option<&Id>,
    chips: &[Chip],
    info: &Info,
) -> Option<FilterGroup> {
    let mut conditions = Vec::new();
    if let Some(option) = source.and_then(|account| info.sources.get(account)) {
        conditions.push(condition(&info.props.source, "is", json!(option)));
    }
    if let Some(label) = label {
        conditions.push(condition(&info.props.labels, "contains", json!(label)));
    }
    conditions.extend(chips.iter().filter_map(|chip| chip.condition(info)));
    (!conditions.is_empty()).then(|| FilterGroup { op: "and".into(), conditions })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn operators_are_told_from_words() {
        assert_eq!(operator(" From: emma "), Some((Operator::From, "emma")));
        assert_eq!(operator("is:"), Some((Operator::Is, "")));
        assert_eq!(operator("fromage"), None);
        assert_eq!(operator("é:"), None);
    }

    #[test]
    fn nothing_asked_for_narrows_nothing() {
        let mut info = Info::default();
        assert_eq!(narrowing(None, None, &[], &info), None);
        // An account the database doesn't know yet can't be filtered by.
        assert_eq!(narrowing(Some(&"a".into()), None, &[], &info), None);
        info.states.insert("Unread".into(), "u".into());
        let group = narrowing(None, Some(&"l".into()), &[Chip::Is(Is::Read)], &info).unwrap();
        assert_eq!(group.conditions.len(), 2);
    }
}
