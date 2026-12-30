import * as GT from "gt-react";

const api = {
  Currency: GT.Currency,
  DateTime: GT.DateTime,
  GTProvider: GT.GTProvider,
  Num: GT.Num,
  Plural: GT.Plural,
  T: GT.T,
  Var: GT.Var,
  getGT: GT.getGT,
  getLocale: GT.getLocale,
  getMessages: GT.getMessages,
  initializeGT: GT.initializeGT,
  isMsg: GT.isMsg,
  msg: GT.msg,
  onLocaleChange: GT.onLocaleChange,
  setLocale: GT.setLocale,
  useGT: GT.useGT,
  useLocale: GT.useLocale,
  useMessages: GT.useMessages,
};

window.VellumGT = api;
window.T = GT.T;
window.Var = GT.Var;
window.Plural = GT.Plural;
window.msg = GT.msg;
window.getGT = GT.getGT;
window.useGT = GT.useGT;
window.useMessages = GT.useMessages;
window.GTProvider = GT.GTProvider;
