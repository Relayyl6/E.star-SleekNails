import { NextResponse } from 'next/server';
import { getAdminDb, getAdminAuth } from '@/lib/firebase/admin';
import { sendEmail } from '@/lib/email';
import { cookies } from 'next/headers';
import { BUFFER_6PM_SLOT, buildWhatsAppUrl, isFivePmSlot, normalizeTimeSlot } from '@/lib/timeSlots';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_ADMINS = ['oseghaleleonard39@gmail.com', 'peteratambaesther@gmail.com'];
const getAdminEmails = () => {
  if (process.env.ADMIN_EMAILS) {
    return process.env.ADMIN_EMAILS.split(',').map(e => e.trim().toLowerCase());
  }
  return DEFAULT_ADMINS;
};

async function verifyAdmin() {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get('session')?.value;
  if (!sessionCookie) return null;

  try {
    const auth = getAdminAuth();
    const decodedToken = await auth.verifySessionCookie(sessionCookie, true);
    if (decodedToken.email && getAdminEmails().includes(decodedToken.email.toLowerCase())) {
      return decodedToken;
    }
    if (decodedToken.admin) {
      return decodedToken;
    }
    return null;
  } catch {
    return null;
  }
}

function buildUpdatedIcs(ref: string, date: string, time: string, items: any[] = []) {
  let durationMinutes = 120;
  try {
    if (items && items.length > 0) {
      let totalMins = 0;
      items.forEach((item: any) => {
        let mins = 0;
        const dStr = item.duration || '';
        if (dStr.includes('h')) mins += parseInt(dStr.split('h')[0], 10) * 60;
        if (dStr.includes('m')) {
          const mMatch = dStr.match(/(\d+)\s*m/);
          if (mMatch) mins += parseInt(mMatch[1], 10);
        }
        if (mins === 0) mins = 60;
        totalMins += mins * (item.quantity || 1);
      });
      if (totalMins > 0) durationMinutes = totalMins;
    }
  } catch {}

  let hours = 18;
  let minutes = 0;
  const match = (time || '').match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (match) {
    hours = parseInt(match[1], 10);
    minutes = match[2] ? parseInt(match[2], 10) : 0;
    const ampm = match[3] ? match[3].toUpperCase() : 'PM';
    if (ampm === 'PM' && hours !== 12) hours += 12;
    if (ampm === 'AM' && hours === 12) hours = 0;
  }

  const [y, m, d] = (date || '').split('-').map(Number);
  const startDate = new Date(Date.UTC(y, m - 1, d, hours - 1, minutes)); // WAT is UTC+1
  const endDate = new Date(startDate.getTime() + durationMinutes * 60 * 1000);
  const formatICSDate = (dt: Date) => dt.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//E.star SleekNails//Booking//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `DTSTART:${formatICSDate(startDate)}`,
    `DTEND:${formatICSDate(endDate)}`,
    `DTSTAMP:${formatICSDate(new Date())}`,
    `UID:${ref}@estarsleeknails.com`,
    'SUMMARY:Updated Appointment @ E.star SleekNails (6:00 PM)',
    `DESCRIPTION:Your appointment has been shifted from 5:00 PM to 6:00 PM. Services: ${(items || []).map((i: any) => i.name).join(', ') || 'Nail Service'}.`,
    'LOCATION:Abuja, Gwarimpa - E.star SleekNails Studio',
    'STATUS:CONFIRMED',
    'SEQUENCE:1',
    'BEGIN:VALARM',
    'TRIGGER:-PT2H',
    'DESCRIPTION:Reminder',
    'ACTION:DISPLAY',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

export async function POST(request: Request) {
  try {
    const admin = await verifyAdmin();
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { bookingId } = body as { bookingId?: string };

    if (!bookingId) {
      return NextResponse.json({ error: 'Missing bookingId' }, { status: 400 });
    }

    const db = getAdminDb();
    const docRef = db.collection('bookings').doc(bookingId);
    const snap = await docRef.get();

    if (!snap.exists) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    const currentData = snap.data() as any;

    if (currentData.status === 'CANCELLED') {
      return NextResponse.json({ error: 'Cannot push a cancelled booking.' }, { status: 400 });
    }

    if (!isFivePmSlot(currentData.time || '')) {
      return NextResponse.json(
        { error: `Only 05:00 PM bookings can be pushed to 06:00 PM (current time: ${currentData.time}).` },
        { status: 400 }
      );
    }

    const bookingDate = currentData.date;

    // Verify 06:00 PM slot is free on that date
    const sameDaySnap = await db.collection('bookings').where('date', '==', bookingDate).get();
    const conflictDoc = sameDaySnap.docs.find(d => {
      if (d.id === bookingId) return false;
      const data = d.data();
      return data.status !== 'CANCELLED' && normalizeTimeSlot(data.time || '') === BUFFER_6PM_SLOT;
    });

    if (conflictDoc) {
      const c = conflictDoc.data();
      const occupant = `${c.firstName || ''} ${c.lastName || ''}`.trim() || c.ref || 'another booking';
      return NextResponse.json(
        { error: `Conflict: 06:00 PM on ${bookingDate} is already occupied by ${occupant}.` },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const previousTime = currentData.time;
    const editHistory = Array.isArray(currentData.editHistory) ? [...currentData.editHistory] : [];
    editHistory.push({
      timestamp: nowIso,
      action: 'PUSHED_5PM_TO_6PM',
      editedBy: admin.email || 'Admin',
      role: 'ADMIN',
      changes: { time: { from: previousTime, to: BUFFER_6PM_SLOT } },
    });

    // 1. Shift booking from 05:00 PM to 06:00 PM
    await docRef.update({
      time: BUFFER_6PM_SLOT,
      previousTime,
      pushedTo6PmAt: nowIso,
      updatedAt: nowIso,
      editHistory,
    });

    // 2. Activate 5 PM -> 6 PM swap for this date so the 5:00 PM slot stays closed on public booking
    await db
      .collection('storefront_config')
      .doc('main')
      .set({ bufferSlot6PmDates: { [bookingDate]: true } }, { merge: true });

    // 3. Send automated notification email to client (plus admin alert)
    let adminEmail = 'peteratambaesther@gmail.com';
    try {
      const settingsSnap = await db.collection('storefront_config').doc('main').get();
      if (settingsSnap.exists) {
        const sData = settingsSnap.data();
        if (sData?.adminEmail && sData.adminEmail !== 'oseghaleleonard39@gmail.com') {
          adminEmail = sData.adminEmail;
        }
      }
    } catch {}

    const ref = currentData.ref || bookingId;
    const formattedDate = new Date(bookingDate + 'T12:00:00').toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });

    let emailSent = false;
    let emailError = '';

    if (currentData.email) {
      try {
        const icsString = buildUpdatedIcs(ref, bookingDate, BUFFER_6PM_SLOT, currentData.items || []);
        const info = await sendEmail({
          to: [currentData.email],
          replyTo: adminEmail,
          subject: `Appointment Time Update: Shifted to 6:00 PM — ${ref}`,
          html: `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; color: #333; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
              <h1 style="color: #1A1414; font-size: 22px; margin-top: 0;">Appointment Shifted to 6:00 PM</h1>
              <p>Hi <strong>${currentData.firstName || 'there'}</strong>,</p>
              <p>To ensure you receive our full unhurried attention, your appointment today/on <strong>${formattedDate}</strong> at <strong>E.star SleekNails</strong> has been shifted by one hour.</p>

              <div style="background-color: #f7fafc; border-left: 4px solid #cbd5e0; padding: 14px; border-radius: 8px; margin: 16px 0;">
                <p style="margin: 0 0 4px 0; font-size: 12px; color: #718096; text-transform: uppercase;">Previous Time</p>
                <p style="margin: 0; font-size: 15px; text-decoration: line-through; color: #999;">${formattedDate} at ${previousTime}</p>
              </div>

              <div style="background-color: #ebf8ff; border-left: 4px solid #2b6cb0; padding: 16px; border-radius: 8px; margin: 16px 0;">
                <p style="margin: 0 0 4px 0; font-size: 12px; color: #2b6cb0; text-transform: uppercase; font-weight: bold;">New Start Time</p>
                <p style="margin: 0; font-size: 19px; font-weight: bold; color: #1A1414;">${formattedDate} at 6:00 PM</p>
              </div>

              <p style="font-size: 14px; color: #4a5568;">Booking Reference: <strong>${ref}</strong>. Your deposit and service details remain completely unchanged.</p>
              <p style="font-size: 14px; color: #4a5568;">If you need to make any adjustments, simply reply to this email or message us on WhatsApp.</p>

              <div style="margin-top: 28px; padding-top: 16px; border-top: 1px solid #eee; font-size: 12px; color: #a0aec0; text-align: center;">
                <p style="margin: 0;">E.star SleekNails &bull; Abuja, Gwarimpa</p>
              </div>
            </div>
          `,
          attachments: [
            {
              filename: 'updated-invite.ics',
              content: Buffer.from(icsString).toString('base64'),
              contentType: 'text/calendar',
            },
          ],
        });
        emailSent = !('success' in (info ?? {}) && (info as any).success === false);
      } catch (err: any) {
        emailError = err?.message || 'Failed to send email';
        console.error('[PUSH-TO-6PM] Failed to send client email:', err);
      }
    }

    const whatsappMessage = `Hi ${currentData.firstName || 'there'}! Quick update from E.star SleekNails regarding your appointment (${ref}) on ${formattedDate}: your session has been shifted from 5:00 PM to 6:00 PM so we can give your nails our full unhurried attention. Thank you for understanding! 💅`;
    const whatsappUrl = buildWhatsAppUrl(currentData.phone, whatsappMessage);

    return NextResponse.json(
      {
        success: true,
        message: emailSent
          ? `Pushed to 6:00 PM, closed 5:00 PM slot on ${bookingDate}, and emailed client.`
          : `Pushed to 6:00 PM & closed 5:00 PM slot on ${bookingDate}.${currentData.email ? ` (Email note: ${emailError || 'not sent'})` : ' (No client email on file)'}`,
        emailSent,
        emailError: emailError || null,
        whatsappUrl,
        date: bookingDate,
        newTime: BUFFER_6PM_SLOT,
      },
      { status: 200 }
    );
  } catch (error: any) {
    console.error('POST /api/vendor/push-to-6pm Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
