/** The backup's file name, dated by the day (UTC) it was exported. */
export const backupFilename = (exportedAt: string) => `menu-backup-${exportedAt.slice(0, 10)}.json`;
