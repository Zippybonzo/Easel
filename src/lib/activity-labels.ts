const LABELS: Record<string, string> = {
  "page.created": "created {page}",
  "page.renamed": "renamed {page}",
  "page.moved": "moved {page}",
  "page.archived": "moved {page} to trash",
  "page.restored": "restored {page}",
  "page.published": "published {page}",
  "page.unpublished": "unpublished {page}",
  "page.locked": "changed the lock on {page}",
  "page.icon_changed": "changed the icon of {page}",
  "page.cover_changed": "changed the cover of {page}",
  "comment.created": "commented on {page}",
  "comment.resolved": "resolved a comment on {page}",
  "database.schema_changed": "changed the properties of {page}",
  "view.created": "added a view to {page}",
  "view.changed": "updated a view of {page}",
  "view.deleted": "deleted a view from {page}",
  "version.restored": "restored a version of {page}",
  "page.deleted": "deleted {page}",
  "property.changed": "changed a property on {page}",
  "comment.reacted": "reacted to a comment on {page}",
  "file.uploaded": "uploaded a file to {page}",
  "member.role_changed": "changed a member’s role",
  "member.joined": "joined the workspace",
  "member.joined_by_link": "joined with an invite link",
  "member.invite_link_created": "created an invite link",
  "member.invite_link_revoked": "turned off an invite link",
  "teamspace.created": "created a teamspace",
  "teamspace.member_added": "added someone to a teamspace",
  "workspace.discord_disconnected": "disconnected Discord",
  "form.submitted": "submitted a response to {page}",
};

/** The sentence for an activity event, with `{page}` where the page it happened to goes. */
export function activityTemplate(kind: string): string {
  return LABELS[kind] ?? "updated {page}";
}

export function describeActivity(kind: string, page: string): string {
  return activityTemplate(kind).replace("{page}", page);
}
