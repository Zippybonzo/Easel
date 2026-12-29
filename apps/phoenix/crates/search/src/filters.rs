//! One description of a search, for quick find and the search page (search-params.ts and
//! filter-match.ts in the web app).

use crate::data::HomeItem;
use jiff::civil::Date;
use jiff::tz::TimeZone;
use jiff::{Timestamp, ToSpan, ZonedDateTime};
use std::sync::Arc;
use url::form_urlencoded::Serializer;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Sort {
    #[default]
    Best,
    Edited,
    Created,
}

impl Sort {
    pub const ALL: [Self; 3] = [Self::Best, Self::Edited, Self::Created];

    pub fn label(self) -> &'static str {
        match self {
            Self::Best => "Best match",
            Self::Edited => "Last edited",
            Self::Created => "Newest",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Best => "relevance",
            Self::Edited => "edited",
            Self::Created => "created",
        }
    }

    pub fn from_name(name: &str) -> Self {
        Self::ALL.into_iter().find(|sort| sort.name() == name).unwrap_or_default()
    }
}

/// "Page" is a page outside a database, and "row" a page inside one.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Page,
    Row,
    Database,
    Base,
}

impl Kind {
    pub const ALL: [Self; 4] = [Self::Page, Self::Row, Self::Database, Self::Base];

    pub fn label(self) -> &'static str {
        match self {
            Self::Page => "Pages",
            Self::Row => "Rows",
            Self::Database => "Databases",
            Self::Base => "Bases",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Page => "page",
            Self::Row => "row",
            Self::Database => "database",
            Self::Base => "base",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub enum Where {
    Teamspace(Arc<str>),
    Private,
    Within(Arc<str>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Edited {
    Today,
    Week,
    Month,
    Year,
    /// The first and last day, either of which can be open.
    Between(Option<Date>, Option<Date>),
}

impl Edited {
    pub const NAMED: [Self; 4] = [Self::Today, Self::Week, Self::Month, Self::Year];

    pub fn label(self) -> String {
        match self {
            Self::Today => "Today".into(),
            Self::Week => "Past week".into(),
            Self::Month => "Past month".into(),
            Self::Year => "Past year".into(),
            Self::Between(Some(from), Some(to)) => format!("{from} – {to}"),
            Self::Between(Some(from), None) => format!("Since {from}"),
            Self::Between(None, Some(to)) => format!("Until {to}"),
            Self::Between(None, None) => "Any time".into(),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Today => "today",
            Self::Week => "week",
            Self::Month => "month",
            Self::Year => "year",
            Self::Between(..) => "custom",
        }
    }

    /// The moments it lets through: from the first, up to but not including the second. Days
    /// start at midnight where this computer is.
    pub fn range(self, now: &ZonedDateTime) -> (Option<Timestamp>, Option<Timestamp>) {
        let start =
            |day: Date| day.to_zoned_datetime(now.time_zone().clone()).ok().map(|z| z.timestamp());
        let ago = |days: i64| now.timestamp().checked_sub((days * 24).hours()).ok();
        match self {
            Self::Today => (start(now.date()), None),
            Self::Week => (ago(7), None),
            Self::Month => (ago(30), None),
            Self::Year => (ago(365), None),
            Self::Between(from, to) => {
                (from.and_then(start), to.and_then(|day| day.tomorrow().ok()).and_then(start))
            }
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct Filters {
    pub kind: Option<Kind>,
    pub place: Option<Where>,
    pub created_by: Option<Arc<str>>,
    pub edited_by: Option<Arc<str>>,
    pub edited: Option<Edited>,
    pub title_only: bool,
    pub favorites: bool,
    pub shared: bool,
    pub sort: Sort,
}

/// The filters that narrow the results, in a fixed order. The sort isn't one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Key {
    Kind,
    Where,
    CreatedBy,
    EditedBy,
    Edited,
    TitleOnly,
    Favorites,
    Shared,
}

impl Key {
    pub const ALL: [Self; 8] = [
        Self::Kind,
        Self::Where,
        Self::CreatedBy,
        Self::EditedBy,
        Self::Edited,
        Self::TitleOnly,
        Self::Favorites,
        Self::Shared,
    ];
}

impl Filters {
    pub fn is_set(&self, key: Key) -> bool {
        match key {
            Key::Kind => self.kind.is_some(),
            Key::Where => self.place.is_some(),
            Key::CreatedBy => self.created_by.is_some(),
            Key::EditedBy => self.edited_by.is_some(),
            Key::Edited => self.edited.is_some(),
            Key::TitleOnly => self.title_only,
            Key::Favorites => self.favorites,
            Key::Shared => self.shared,
        }
    }

    pub fn without(mut self, key: Key) -> Self {
        match key {
            Key::Kind => self.kind = None,
            Key::Where => self.place = None,
            Key::CreatedBy => self.created_by = None,
            Key::EditedBy => self.edited_by = None,
            Key::Edited => self.edited = None,
            Key::TitleOnly => self.title_only = false,
            Key::Favorites => self.favorites = false,
            Key::Shared => self.shared = false,
        }
        self
    }

    pub fn count(&self) -> usize {
        Key::ALL.into_iter().filter(|key| self.is_set(*key)).count()
    }

    /// What `/api/search` takes. The words may be empty when there's a filter.
    pub fn api(&self, words: &str, now: &ZonedDateTime, limit: usize, offset: usize) -> String {
        let mut query = Serializer::new(String::new());
        query.append_pair("q", words).append_pair("limit", &limit.to_string());
        if offset > 0 {
            query.append_pair("offset", &offset.to_string());
        }
        if let Some(kind) = self.kind {
            query.append_pair("kind", kind.name());
        }
        match &self.place {
            Some(Where::Teamspace(id)) => query.append_pair("teamspaceId", id),
            Some(Where::Within(id)) => query.append_pair("within", id),
            Some(Where::Private) => query.append_pair("private", "1"),
            None => &mut query,
        };
        if let Some(id) = &self.created_by {
            query.append_pair("createdBy", id);
        }
        if let Some(id) = &self.edited_by {
            query.append_pair("editedBy", id);
        }
        let (after, before) = self.edited.map_or((None, None), |edited| edited.range(now));
        for (name, moment) in [("after", after), ("before", before)] {
            if let Some(moment) = moment {
                query.append_pair(name, &format!("{moment:.3}"));
            }
        }
        for (name, on) in
            [("titleOnly", self.title_only), ("favorites", self.favorites), ("shared", self.shared)]
        {
            if on {
                query.append_pair(name, "1");
            }
        }
        if self.sort != Sort::Best {
            query.append_pair("sort", self.sort.name());
        }
        query.append_pair("counts", "1").append_pair("typos", "1");
        format!("/api/search?{}", query.finish())
    }

    /// The same filters the server applies, on pages that are already here.
    pub fn lets_through(&self, page: &HomeItem, now: &ZonedDateTime) -> bool {
        let hit = &page.hit;
        let kind = match hit.kind.as_ref() {
            "database" => Kind::Database,
            "base" => Kind::Base,
            _ if hit.row => Kind::Row,
            _ => Kind::Page,
        };
        let placed = match &self.place {
            None => true,
            Some(Where::Teamspace(id)) => hit.teamspace_id.as_ref() == Some(id),
            Some(Where::Private) => hit.teamspace_id.is_none(),
            Some(Where::Within(id)) => {
                hit.page_id == *id || hit.path.iter().any(|step| step.id == *id)
            }
        };
        let in_time = self.edited.is_none_or(|edited| {
            let at = hit.last_edited_at.as_ref().or(hit.created_at.as_ref());
            let Some(at) = at.and_then(|at| moment(at)) else {
                return false;
            };
            let (after, before) = edited.range(now);
            after.is_none_or(|after| at >= after) && before.is_none_or(|before| at < before)
        });
        let editor = hit.last_edited_by.as_ref().or(hit.created_by.as_ref());
        self.kind.is_none_or(|want| want == kind)
            && placed
            && in_time
            && self.created_by.as_ref().is_none_or(|id| hit.created_by.as_ref() == Some(id))
            && self.edited_by.as_ref().is_none_or(|id| editor == Some(id))
            && (!self.favorites || page.favorite)
            && (!self.shared || page.shared)
    }
}

/// A time as the server writes it. The database's own have a space and no zone, and mean UTC.
pub fn moment(text: &str) -> Option<Timestamp> {
    text.parse().ok().or_else(|| {
        let plain: jiff::civil::DateTime = text.replace(' ', "T").parse().ok()?;
        Some(plain.to_zoned_datetime(TimeZone::UTC).ok()?.timestamp())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::Hit;

    fn now() -> ZonedDateTime {
        "2026-12-29T15:00:00+01:00[Europe/Paris]".parse().unwrap()
    }

    #[test]
    fn asks_the_server_for_what_is_set() {
        let filters = Filters {
            kind: Some(Kind::Database),
            place: Some(Where::Private),
            edited: Some(Edited::Today),
            sort: Sort::Edited,
            ..Filters::default()
        };
        assert_eq!(
            filters.api("road map", &now(), 30, 0),
            "/api/search?q=road+map&limit=30&kind=database&private=1\
             &after=2026-12-28T23%3A00%3A00.000Z&sort=edited&counts=1&typos=1"
        );
        assert_eq!(filters.count(), 3);
        assert_eq!(filters.without(Key::Where).count(), 2);
    }

    #[test]
    fn a_custom_range_holds_its_last_day() {
        let day = |text: &str| text.parse::<Date>().unwrap();
        let (from, to) =
            Edited::Between(Some(day("2026-12-01")), Some(day("2026-12-24"))).range(&now());
        assert_eq!(from.unwrap().to_string(), "2026-11-30T23:00:00Z");
        assert_eq!(to.unwrap().to_string(), "2026-12-24T23:00:00Z");
    }

    #[test]
    fn narrows_what_is_here_as_the_server_would() {
        let page = HomeItem {
            hit: Hit {
                page_id: "a".into(),
                row: true,
                created_by: Some("me".into()),
                last_edited_at: Some("2026-12-29 09:00:00".into()),
                ..Hit::default()
            },
            favorite: true,
            ..HomeItem::default()
        };
        let passes = |filters: Filters| filters.lets_through(&page, &now());
        assert!(passes(Filters::default()));
        assert!(passes(Filters { kind: Some(Kind::Row), ..Filters::default() }));
        assert!(!passes(Filters { kind: Some(Kind::Page), ..Filters::default() }));
        assert!(passes(Filters { edited_by: Some("me".into()), ..Filters::default() }));
        assert!(passes(Filters { edited: Some(Edited::Today), ..Filters::default() }));
        assert!(!passes(Filters { shared: true, ..Filters::default() }));
    }
}
