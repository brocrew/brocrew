/**
 * The argument fields a plugin's tool names files in, by plugin and tool. A request does not say
 * which of its strings is a path on the server, so these are named. What a plugin hands back needs
 * no list: it is a file in that plugin's `downloads` folder.
 */
export const PLUGIN_FILE_FIELDS: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  chrome: { upload_file: ['paths'] },
  whatsapp: { send_to_group: ['file'] },
  google: {
    gmail_create_draft: ['attachments'],
    gmail_update_draft: ['attachments'],
    drive_save_file: ['file'],
  },
}
