/**
 * Room for uploads in the user's Claude account. Everyone who uses one copy of the artifact shares
 * a database of 100 MB, and base64 makes files a third larger.
 */
export const MEDIA_FILE_MAX = 4 * 1024 * 1024;
export const MEDIA_TOTAL_MAX = 45 * 1024 * 1024;
