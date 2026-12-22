/** The complete list of messages the renderer may send. The preload exposes nothing else. */
export const CHANNELS = {
  accountStatus: 'account.status',
  accountStartDemo: 'account.startDemo',
  accountLeaveDemo: 'account.leaveDemo',
  accountChooseFile: 'account.chooseFile',
  accountOpenSetup: 'account.openSetup',
  accountConnect: 'account.connect',
  accountCancelConnect: 'account.cancelConnect',
  accountDisconnect: 'account.disconnect',
  mailList: 'mail.list',
  mailGet: 'mail.get',
  syncRun: 'sync.run',
  syncOlder: 'sync.older',
  groupPreview: 'group.preview',
  groupCreate: 'group.create',
  groupAssign: 'group.assign',
  groupRemove: 'group.remove',
  groupAutomatic: 'group.automatic',
  groupRename: 'group.rename',
  groupDelete: 'group.delete',
  groupRestore: 'group.restore',
  accountNotifications: 'account.notifications',
  accountKeepAll: 'account.keepAll',
  accountShowCodes: 'account.showCodes',
  codeCopy: 'code.copy',
  appTheme: 'app.theme',
  appSetTheme: 'app.setTheme',
} as const;

/** The one message the main process may send. It carries no data: the renderer asks for what it needs. */
export const CHANGED = 'mail.changed';
