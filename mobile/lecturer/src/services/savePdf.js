import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as FileSystem from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'
import { FOLDER_KEY, getSaveFolderLabel, forgetSaveFolder } from './saveCsv'
import { bytesToBase64 } from './base64'

// The attendance PDF (FR-313), saved the same way as the CSV: on Android into the folder the lecturer
// picked once for exports, on iPhone through the share sheet. The browser version is savePdf.web.js.
const SAF = FileSystem.StorageAccessFramework
const PDF = 'application/pdf'

async function writeInto(folderUri, base64, filename) {
  // Android adds the .pdf from the MIME type, and "name (1).pdf" if the name is taken.
  const fileUri = await SAF.createFileAsync(folderUri, filename.replace(/\.pdf$/i, ''), PDF)
  await SAF.writeAsStringAsync(fileUri, base64, { encoding: 'base64' })
  return `Saved ${decodeURIComponent(fileUri).split('/').pop()} to ${(await getSaveFolderLabel()) ?? 'your chosen folder'}`
}

async function saveOnAndroid(base64, filename) {
  const remembered = await AsyncStorage.getItem(FOLDER_KEY)
  if (remembered) {
    try {
      return await writeInto(remembered, base64, filename)
    } catch {
      // The folder was deleted or access was withdrawn: ask for a folder again.
      await forgetSaveFolder()
    }
  }
  const picked = await SAF.requestDirectoryPermissionsAsync(SAF.getUriForDirectoryInRoot('Download'))
  if (!picked.granted) throw new Error('No folder chosen, so the PDF was not saved.')
  await AsyncStorage.setItem(FOLDER_KEY, picked.directoryUri)
  return writeInto(picked.directoryUri, base64, filename)
}

async function shareOnIos(base64, filename) {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Sharing is not available on this device.')
  }
  const uri = FileSystem.cacheDirectory + filename
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: 'base64' })
  await Sharing.shareAsync(uri, { mimeType: PDF, UTI: 'com.adobe.pdf', dialogTitle: 'Save PDF' })
  return null
}

// bytes: the file's ArrayBuffer. Returns a message to show, or null when the share sheet showed the outcome.
export async function savePdf(bytes, filename) {
  const base64 = bytesToBase64(bytes)
  return Platform.OS === 'android' ? saveOnAndroid(base64, filename) : shareOnIos(base64, filename)
}
