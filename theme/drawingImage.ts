import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Alert } from 'react-native';

export type DrawingImageFields = {
  imageUrl?: string;
  image?: string;
};

// Drawings stored before mid-2026 are PNG; newer iOS submissions are JPEG.
// Sniff by inline base64 prefix or storage URL extension so we set the
// right MIME / file extension everywhere we hand the image off.
function isJpegImage(d: DrawingImageFields): boolean {
  if (d.image) return d.image.startsWith('/9j/');
  if (d.imageUrl) return /\.jpe?g(\?|$)/i.test(d.imageUrl);
  return false;
}

export function drawingImageUri(d: DrawingImageFields): string {
  if (d.imageUrl) return d.imageUrl;
  if (d.image) {
    const mime = isJpegImage(d) ? 'image/jpeg' : 'image/png';
    return `data:${mime};base64,${d.image}`;
  }
  return '';
}

export async function shareDrawing(d: DrawingImageFields): Promise<void> {
  const jpeg = isJpegImage(d);
  const ext = jpeg ? 'jpg' : 'png';
  const mimeType = jpeg ? 'image/jpeg' : 'image/png';
  const filename = `${FileSystem.cacheDirectory}shared-image.${ext}`;
  if (d.imageUrl) {
    try {
      await FileSystem.downloadAsync(d.imageUrl, filename);
    } catch {
      Alert.alert('Sharing failed', 'Could not download the image to share.');
      return;
    }
  } else if (d.image) {
    const base64 = d.image.replace(/^data:image\/\w+;base64,/, '');
    await FileSystem.writeAsStringAsync(filename, base64, {
      encoding: FileSystem.EncodingType.Base64,
    });
  } else {
    return;
  }
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(filename, {
      mimeType,
      dialogTitle: 'Share your drawing!',
    });
  } else {
    Alert.alert('Sharing unavailable', 'Sharing is not available on this device.');
  }
}
