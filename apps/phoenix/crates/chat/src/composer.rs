/// A message being written, kept while its room isn't on screen.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Draft {
    pub text: String,
}
