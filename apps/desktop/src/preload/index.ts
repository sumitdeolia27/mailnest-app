import { contextBridge, ipcRenderer } from 'electron';
import type { MailNestApi } from '../shared/api';
import { CHANGED, CHANNELS } from '../shared/channels';

const api: MailNestApi = {
  accountStatus: () => ipcRenderer.invoke(CHANNELS.accountStatus),
  startDemo: () => ipcRenderer.invoke(CHANNELS.accountStartDemo),
  leaveDemo: () => ipcRenderer.invoke(CHANNELS.accountLeaveDemo),
  chooseSignInFile: () => ipcRenderer.invoke(CHANNELS.accountChooseFile),
  openSetupPage: (request) => ipcRenderer.invoke(CHANNELS.accountOpenSetup, request),
  connectGmail: () => ipcRenderer.invoke(CHANNELS.accountConnect),
  cancelConnect: () => ipcRenderer.invoke(CHANNELS.accountCancelConnect),
  disconnectGmail: () => ipcRenderer.invoke(CHANNELS.accountDisconnect),
  listMail: (request) => ipcRenderer.invoke(CHANNELS.mailList, request),
  getMail: (request) => ipcRenderer.invoke(CHANNELS.mailGet, request),
  runSync: () => ipcRenderer.invoke(CHANNELS.syncRun),
  loadOlder: () => ipcRenderer.invoke(CHANNELS.syncOlder),
  previewGroup: (draft) => ipcRenderer.invoke(CHANNELS.groupPreview, draft),
  createGroup: (draft) => ipcRenderer.invoke(CHANNELS.groupCreate, draft),
  assignToGroup: (request) => ipcRenderer.invoke(CHANNELS.groupAssign, request),
  removeFromGroup: (request) => ipcRenderer.invoke(CHANNELS.groupRemove, request),
  setAutomaticGroups: (request) => ipcRenderer.invoke(CHANNELS.groupAutomatic, request),
  renameGroup: (request) => ipcRenderer.invoke(CHANNELS.groupRename, request),
  deleteGroup: (request) => ipcRenderer.invoke(CHANNELS.groupDelete, request),
  restoreGroups: () => ipcRenderer.invoke(CHANNELS.groupRestore),
  setNotifications: (request) => ipcRenderer.invoke(CHANNELS.accountNotifications, request),
  setKeepAllMail: (request) => ipcRenderer.invoke(CHANNELS.accountKeepAll, request),
  setShowCodes: (request) => ipcRenderer.invoke(CHANNELS.accountShowCodes, request),
  copyCode: (request) => ipcRenderer.invoke(CHANNELS.codeCopy, request),
  theme: () => ipcRenderer.invoke(CHANNELS.appTheme),
  setTheme: (request) => ipcRenderer.invoke(CHANNELS.appSetTheme, request),
  onChanged: (listener) => {
    // The event object is not passed on, so the page gets no way to reach Electron.
    const forward = () => listener();
    ipcRenderer.on(CHANGED, forward);
    return () => { ipcRenderer.off(CHANGED, forward); };
  },
};

contextBridge.exposeInMainWorld('mailnest', api);
