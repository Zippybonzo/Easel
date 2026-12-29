//! Against a running server (see docs/phoenix.md for a local one):
//!
//!   EASEL_TEST_SERVER=http://localhost:8787 EASEL_TEST_LOGIN=name:password \
//!     cargo test -p phoenix-client --test live -- --ignored

use futures::StreamExt;
use futures::executor::block_on;
use phoenix_client::{Client, Error, SocketEvent};

fn client() -> (Client, String, String) {
    let server = std::env::var("EASEL_TEST_SERVER").expect("EASEL_TEST_SERVER");
    let login = std::env::var("EASEL_TEST_LOGIN").expect("EASEL_TEST_LOGIN");
    let (name, password) = login.split_once(':').unwrap();
    (Client::new(server.parse().unwrap()).unwrap(), name.into(), password.into())
}

#[test]
#[ignore = "needs a server"]
fn signs_in_reads_and_connects() {
    let (client, name, password) = client();
    assert_eq!(block_on(client.sidebar()), Err(Error::SignedOut));
    let wrong = block_on(client.sign_in_with_password(&name, "not the password")).unwrap_err();
    assert_eq!(wrong.title, "Wrong username or password");
    block_on(client.sign_in_with_password(&name, &password)).unwrap();

    let me = block_on(client.me()).unwrap();
    client.set_workspace(Some(&me.workspace.unwrap().id));
    let sidebar = block_on(client.sidebar()).unwrap();
    let page = sidebar.teamspaces[0].pages.iter().find(|p| &*p.kind == "page").unwrap();
    assert_eq!(block_on(client.page(&page.id)).unwrap().page.title, page.title);
    assert!(block_on(client.page_document(&page.id)).unwrap().blocks.is_array());
    block_on(client.page_trail(&page.id)).unwrap();
    for node in sidebar.teamspaces[0].pages.iter().filter(|p| p.has_children) {
        block_on(client.page_children(&node.id)).unwrap();
    }

    let (_socket, mut events) = client.socket(&format!("/ws/{}", page.id));
    assert!(matches!(block_on(events.next()), Some(SocketEvent::Open)));
    assert!(matches!(block_on(events.next()), Some(SocketEvent::Binary(_))));

    block_on(client.sign_out());
    assert!(client.session().is_none());
}
