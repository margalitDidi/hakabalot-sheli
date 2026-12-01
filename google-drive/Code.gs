/**
 * הקבלות שלי — גיבוי אוטומטי לגוגל דרייב
 * הסקריפט רץ בחשבון הגוגל שלך ושומר כל קבלה שהאפליקציה שולחת
 * בתיקייה: הקבלות שלי / שנה / חודש
 *
 * הפעלה ראשונה: להריץ את הפונקציה setup פעם אחת (היא יוצרת קוד סודי ותיקייה).
 */

const ROOT_NAME = 'הקבלות שלי';

function setup() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('SECRET');
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    props.setProperty('SECRET', secret);
  }
  const root = getRoot_();
  Logger.log('התיקייה בדרייב: ' + root.getUrl());
  Logger.log('הקוד הסודי (להדביק ב-Supabase בשם DRIVE_SECRET): ' + secret);
}

function getRoot_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('ROOT_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* נמחקה? ניצור חדשה */ }
  }
  const it = DriveApp.getFoldersByName(ROOT_NAME);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_NAME);
  props.setProperty('ROOT_ID', folder.getId());
  return folder;
}

function sub_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return out_({ ok: true, service: 'receipts-drive-backup' });
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || body.secret !== secret) return out_({ ok: false, error: 'unauthorized' });

    const folder = sub_(sub_(getRoot_(), String(body.year)), String(body.month));
    const existing = folder.getFilesByName(body.name);
    if (existing.hasNext()) return out_({ ok: true, id: existing.next().getId(), existed: true });

    const blob = Utilities.newBlob(Utilities.base64Decode(body.data), body.mime, body.name);
    const file = folder.createFile(blob);
    if (body.description) file.setDescription(body.description);
    return out_({ ok: true, id: file.getId() });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}
