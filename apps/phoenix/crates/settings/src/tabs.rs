//! The parts of Settings, and which of them someone gets.

use crate::{account::Account, alerts::Alerts, people::People, plan::Plans, workspace::Workspace};
use gpui_kit::{AnyElement, App, Entity, IntoElement, Window};
use phoenix_core::store;
use phoenix_ui::Choice;

pub const COMPUTER: &str = "computer";

/// The server-backed parts. Each asks for what it shows when it's opened.
pub struct Tabs {
    account: Entity<Account>,
    alerts: Entity<Alerts>,
    workspace: Entity<Workspace>,
    people: Entity<People>,
    plan: Entity<Plans>,
}

fn admin(cx: &App) -> bool {
    matches!(store(cx).read(cx).user.role.as_ref(), "owner" | "admin")
}

pub fn choices(cx: &App) -> Vec<Choice> {
    let mut all = vec![
        Choice::new(COMPUTER, "This computer"),
        Choice::new("account", "Account"),
        Choice::new("notifications", "Notifications"),
    ];
    if admin(cx) {
        all.push(Choice::new("workspace", "Workspace"));
        all.push(Choice::new("people", "People"));
        all.push(Choice::new("plan", "Plan"));
    }
    all
}

impl Tabs {
    pub fn new(window: &mut Window, cx: &mut App) -> Self {
        Self {
            account: Account::new(window, cx),
            alerts: Alerts::new(cx),
            workspace: Workspace::new(window, cx),
            people: People::new(cx),
            plan: Plans::new(cx),
        }
    }

    pub fn load(&self, tab: &str, window: &mut Window, cx: &mut App) {
        match tab {
            "account" => self.account.update(cx, |this, cx| this.load(window, cx)),
            "notifications" => self.alerts.update(cx, |this, cx| this.load(window, cx)),
            "workspace" => self.workspace.update(cx, |this, cx| this.load(window, cx)),
            "people" => self.people.update(cx, |this, cx| this.load(window, cx)),
            "plan" => self.plan.update(cx, |this, cx| this.load(window, cx)),
            _ => {}
        }
    }

    pub fn view(&self, tab: &str) -> Option<AnyElement> {
        Some(match tab {
            "account" => self.account.clone().into_any_element(),
            "notifications" => self.alerts.clone().into_any_element(),
            "workspace" => self.workspace.clone().into_any_element(),
            "people" => self.people.clone().into_any_element(),
            "plan" => self.plan.clone().into_any_element(),
            _ => return None,
        })
    }
}
