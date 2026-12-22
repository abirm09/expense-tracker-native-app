import { Linking } from 'react-native';

import { showAlert } from '@/lib/dialogs';

/** Digits only, with Bangladeshi local mobile numbers (01XXXXXXXXX) given the 88 country code. */
export function toWhatsAppNumber(raw: string | null | undefined): string {
  let digits = (raw ?? '').replace(/[^0-9]/g, '');
  if (digits.startsWith('01') && digits.length === 11) {
    digits = `88${digits}`;
  }
  return digits;
}

/** Keep digits and a single leading "+" so the dialer receives a clean number. */
export function toDialableNumber(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  const digits = trimmed.replace(/[^0-9]/g, '');
  return trimmed.startsWith('+') ? `+${digits}` : digits;
}

/** A phone number must contain 6–15 digits (E.164 allows at most 15). */
export function isValidPhoneNumber(raw: string): boolean {
  if (!/^\+?[0-9\s\-().]+$/.test(raw.trim())) return false;
  const digits = raw.replace(/[^0-9]/g, '');
  return digits.length >= 6 && digits.length <= 15;
}

export async function openWhatsApp(phone: string | null | undefined, whatsapp?: string | null) {
  const number = toWhatsAppNumber(whatsapp?.trim() || phone);
  if (number.length < 6) {
    showAlert('No WhatsApp number', 'Add a valid phone or WhatsApp number for this user first.');
    return;
  }

  const appUrl = `whatsapp://send?phone=${number}`;
  const webUrl = `https://wa.me/${number}`;

  try {
    if (await Linking.canOpenURL(appUrl)) {
      await Linking.openURL(appUrl);
    } else {
      await Linking.openURL(webUrl);
    }
  } catch {
    try {
      await Linking.openURL(webUrl);
    } catch {
      showAlert('Error', 'Could not open WhatsApp');
    }
  }
}

export async function callPhone(phone: string | null | undefined) {
  const number = toDialableNumber(phone);
  if (number.replace('+', '').length < 3) {
    showAlert('No phone number', 'This user does not have a valid phone number.');
    return;
  }

  try {
    await Linking.openURL(`tel:${number}`);
  } catch {
    showAlert('Error', 'Could not start a phone call on this device');
  }
}
