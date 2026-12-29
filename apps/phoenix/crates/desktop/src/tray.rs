//! Easel in the corner of the taskbar, where it stays while its window is closed. A Mac keeps it
//! in the dock instead.

/// What was picked there.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayPick {
    Open,
    NewPage,
    Quit,
}

#[cfg(any(target_os = "linux", windows))]
const MENU: [(&str, TrayPick); 3] = [
    ("Open Easel", TrayPick::Open),
    ("New page", TrayPick::NewPage),
    ("Quit Easel", TrayPick::Quit),
];

/// The icon stays for as long as this does.
pub struct Tray(#[allow(dead_code)] sys::Tray);

impl Tray {
    /// Call it on the main thread. `picked` can be called on any.
    pub fn new(picked: impl Fn(TrayPick) + Send + Sync + 'static) -> anyhow::Result<Self> {
        sys::tray(Box::new(picked)).map(Self)
    }
}

type Picked = Box<dyn Fn(TrayPick) + Send + Sync>;

/// The icon's pixels, red first, and its side.
#[cfg(any(target_os = "linux", windows))]
fn picture() -> anyhow::Result<(Vec<u8>, u32)> {
    let picture = image::load_from_memory(include_bytes!("tray.png"))?.into_rgba8();
    let side = picture.width();
    Ok((picture.into_raw(), side))
}

#[cfg(windows)]
mod sys {
    use super::{MENU, Picked, TrayPick};
    use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
    use tray_icon::{
        Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent,
    };

    pub type Tray = TrayIcon;

    pub fn tray(picked: Picked) -> anyhow::Result<Tray> {
        let picked = std::sync::Arc::new(picked);
        let menu = Menu::new();
        let mut ids = Vec::new();
        for (label, pick) in MENU {
            if pick == TrayPick::Quit {
                menu.append(&PredefinedMenuItem::separator())?;
            }
            let item = MenuItem::new(label, true, None);
            menu.append(&item)?;
            ids.push((item.id().clone(), pick));
        }
        let chosen = picked.clone();
        MenuEvent::set_event_handler(Some(std::sync::Arc::new(move |event: MenuEvent| {
            if let Some((_, pick)) = ids.iter().find(|(id, _)| *id == event.id) {
                chosen(*pick);
            }
        })));
        TrayIconEvent::set_event_handler(Some(move |event| {
            let left = MouseButton::Left;
            if matches!(event, TrayIconEvent::Click { button, button_state: MouseButtonState::Up, .. } if button == left)
            {
                picked(TrayPick::Open);
            }
        }));
        let (pixels, side) = super::picture()?;
        Ok(TrayIconBuilder::new()
            .with_tooltip(crate::NAME)
            .with_icon(Icon::from_rgba(pixels, side, side)?)
            .with_menu(Box::new(menu))
            .with_menu_on_left_click(false)
            .build()?)
    }
}

#[cfg(target_os = "linux")]
mod sys {
    use super::{MENU, Picked, TrayPick};
    use ksni::blocking::{Handle, TrayMethods};
    use ksni::menu::{MenuItem, StandardItem};

    pub type Tray = Handle<Item>;

    pub struct Item {
        picked: Picked,
        picture: ksni::Icon,
    }

    impl ksni::Tray for Item {
        fn id(&self) -> String {
            crate::APP_ID.into()
        }

        fn title(&self) -> String {
            crate::NAME.into()
        }

        fn icon_pixmap(&self) -> Vec<ksni::Icon> {
            vec![self.picture.clone()]
        }

        fn activate(&mut self, _: i32, _: i32, _: Option<String>) {
            (self.picked)(TrayPick::Open);
        }

        fn menu(&self) -> Vec<MenuItem<Self>> {
            let mut menu = Vec::new();
            for (label, pick) in MENU {
                if pick == TrayPick::Quit {
                    menu.push(MenuItem::Separator);
                }
                menu.push(MenuItem::Standard(StandardItem {
                    label: label.into(),
                    activate: Box::new(move |this: &mut Self, _| (this.picked)(pick)),
                    ..StandardItem::default()
                }));
            }
            menu
        }
    }

    pub fn tray(picked: Picked) -> anyhow::Result<Tray> {
        let (mut data, side) = super::picture()?;
        // Alpha first is how it's asked for.
        data.as_chunks_mut::<4>().0.iter_mut().for_each(|pixel| pixel.rotate_right(1));
        let picture = ksni::Icon { width: side as i32, height: side as i32, data };
        Ok(Item { picked, picture }.spawn()?)
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
mod sys {
    use super::Picked;

    pub struct Tray;

    pub fn tray(_: Picked) -> anyhow::Result<Tray> {
        Ok(Tray)
    }
}
