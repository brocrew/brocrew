/**
 * What each tool does, in the words a person reads when an agent has to ask: "BroBot wants to …".
 * They have to be true for every call of the tool; what exactly is asked stands below them.
 */
export const WANTS_TO: Readonly<Record<string, string>> = {
  list_accounts: 'see which Google accounts are linked',
  gmail_search: 'search your Gmail',
  gmail_read: 'read an email in your Gmail',
  gmail_labels: 'see your Gmail labels',
  gmail_download_attachment: 'save an attachment from your Gmail',
  gmail_list_drafts: 'see your Gmail drafts',
  gmail_create_draft: 'write a draft in your Gmail',
  gmail_update_draft: 'change a draft in your Gmail',
  gmail_delete_draft: 'delete a draft in your Gmail',
  drive_search: 'search your Google Drive',
  drive_list: 'see the files in a Google Drive folder',
  drive_get_file: 'see the details of a file in Google Drive',
  drive_download: 'download a file from Google Drive',
  drive_save_file: 'save a new file to Google Drive',
  drive_create_folder: 'make a new folder in Google Drive',
}
