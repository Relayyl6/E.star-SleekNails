import { NextResponse } from 'next/server';
import { getAdminDb, getAdminAuth } from '@/lib/firebase/admin';
import { cookies } from 'next/headers';
import { normalizeTimeSlot } from '@/lib/timeSlots';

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
  } catch (error) {
    return null;
  }
}

// GET: Fetch bookings, store operating hours, and services catalog for calendar
export async function GET(request: Request) {
  try {
    const admin = await verifyAdmin();
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const month = searchParams.get('month'); // e.g. "2026-10"
    const db = getAdminDb();

    // Fetch bookings
    const bookingsSnap = await db.collection('bookings').get();
    let bookings = bookingsSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    // Filter by month if provided (e.g. "2026-10")
    if (month) {
      bookings = bookings.filter((b: any) => b.date && b.date.startsWith(month));
    }

    // Sort by date ascending, then time
    bookings.sort((a: any, b: any) => {
      const cmpDate = (a.date || '').localeCompare(b.date || '');
      if (cmpDate !== 0) return cmpDate;
      return (a.time || '').localeCompare(b.time || '');
    });

    // Fetch store operating hours & 6:00 PM buffer config from storefront config
    let storeHours: any[] = [];
    let bufferSlot6PmGlobal = false;
    let bufferSlot6PmDates: Record<string, boolean> = {};
    try {
      const configDoc = await db.collection('storefront_config').doc('main').get();
      if (configDoc.exists) {
        const configData = configDoc.data();
        if (configData?.hours) {
          const raw = configData.hours;
          storeHours = Array.isArray(raw) ? raw : Object.values(raw);
        }
        bufferSlot6PmGlobal = !!configData?.bufferSlot6PmGlobal;
        bufferSlot6PmDates = configData?.bufferSlot6PmDates || {};
      }
    } catch (e) {
      console.error('Error fetching storefront hours:', e);
    }

    // Fetch services catalog so vendor can pick a service in the modal
    let services: any[] = [];
    try {
      const servicesSnap = await db.collection('services').get();
      services = servicesSnap.docs.map(doc => ({
        id: doc.id,
        name: doc.data().name,
        price: doc.data().price,
        duration: doc.data().duration
      }));
    } catch (e) {
      console.error('Error fetching services catalog:', e);
    }

    return NextResponse.json({
      bookings,
      storeHours,
      services,
      bufferSlot6PmGlobal,
      bufferSlot6PmDates
    }, { status: 200 });
  } catch (error: any) {
    console.error('GET /api/vendor/calendar Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// POST: Lock time slot(s) / create an offline booking
export async function POST(request: Request) {
  try {
    const admin = await verifyAdmin();
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();

    // Disallow creating bookings or locking slots on past dates
    const today = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

    // BULK MULTI-DATE LOCK MODE: { entries: Array<{ date: string; times: string[] }>, notes?: string }
    if (Array.isArray(body.entries)) {
      const rawEntries: Array<{ date: string; times: string[] }> = body.entries;
      const validEntries = rawEntries
        .filter(e => e && typeof e.date === 'string' && e.date >= todayStr && Array.isArray(e.times) && e.times.length > 0)
        .map(e => ({
          date: e.date.trim(),
          times: Array.from(new Set(e.times.map(t => normalizeTimeSlot(t)).filter(Boolean)))
        }))
        .filter(e => e.times.length > 0);

      if (validEntries.length === 0) {
        return NextResponse.json({ error: 'Please select at least one future date and time slot to lock.' }, { status: 400 });
      }

      const sortedDates = validEntries.map(e => e.date).sort();
      const minDate = sortedDates[0];
      const maxDate = sortedDates[sortedDates.length - 1];

      const db = getAdminDb();
      const existingSnap = await db.collection('bookings')
        .where('date', '>=', minDate)
        .where('date', '<=', maxDate)
        .get();

      const occupiedSet = new Set<string>();
      existingSnap.docs.forEach(doc => {
        const d = doc.data();
        if (d.status !== 'CANCELLED' && d.date && d.time) {
          occupiedSet.add(`${d.date}|${normalizeTimeSlot(d.time)}`);
        }
      });

      const notesStr = typeof body.notes === 'string' && body.notes.trim()
        ? body.notes.trim()
        : 'Blocked by studio';
      const nowIso = new Date().toISOString();

      const toCreate: any[] = [];
      let skippedCount = 0;

      for (const entry of validEntries) {
        for (const slotTime of entry.times) {
          const key = `${entry.date}|${slotTime}`;
          if (occupiedSet.has(key)) {
            skippedCount++;
            continue;
          }
          occupiedSet.add(key);

          const randomRefNum = Math.floor(100000 + Math.random() * 900000);
          const docId = `offline_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
          toCreate.push({
            id: docId,
            ref: `BLK-${randomRefNum}`,
            date: entry.date,
            time: slotTime,
            status: 'CONFIRMED',
            source: 'OFFLINE',
            isOffline: true,
            isBlocked: true,
            firstName: 'Blocked',
            lastName: 'Slot',
            email: '',
            phone: '',
            instagram: '',
            notes: notesStr,
            serviceName: '',
            items: [{ name: 'Blocked Time Slot', price: '₦0', quantity: 1 }],
            total: '₦0',
            createdAt: nowIso
          });
        }
      }

      if (toCreate.length === 0) {
        return NextResponse.json({
          error: 'All selected slots across those dates are already occupied or locked.'
        }, { status: 409 });
      }

      // Commit in Firestore batches (max 400 ops per batch)
      const CHUNK_SIZE = 400;
      for (let i = 0; i < toCreate.length; i += CHUNK_SIZE) {
        const batch = db.batch();
        const chunk = toCreate.slice(i, i + CHUNK_SIZE);
        for (const payload of chunk) {
          batch.set(db.collection('bookings').doc(payload.id), payload);
        }
        await batch.commit();
      }

      const lockedDatesCount = new Set(toCreate.map(d => d.date)).size;
      return NextResponse.json({
        success: true,
        count: toCreate.length,
        skippedCount,
        datesCount: lockedDatesCount,
        message: skippedCount > 0
          ? `Locked ${toCreate.length} slot(s) across ${lockedDatesCount} date(s). (${skippedCount} already-booked/locked slot(s) skipped)`
          : `Successfully locked ${toCreate.length} slot(s) across ${lockedDatesCount} date(s).`
      }, { status: 200 });
    }

    const {
      date,
      time, // string or array of strings, e.g. "12:00 PM" or ["09:00 AM", "12:00 PM", "03:00 PM", "05:00 PM"]
      firstName = '',
      lastName = '',
      email = '',
      phone = '',
      instagram = '',
      notes = '',
      serviceName = '',
      total = 0,
      isBlocked = true
    } = body;

    if (!date || !time) {
      return NextResponse.json({ error: 'Date and time are required' }, { status: 400 });
    }

    if (date < todayStr) {
      return NextResponse.json({ error: 'Cannot lock or create bookings for past dates.' }, { status: 400 });
    }

    const timesToLock: string[] = Array.isArray(time) ? time : [time];
    if (timesToLock.length === 0) {
      return NextResponse.json({ error: 'At least one time slot is required' }, { status: 400 });
    }

    const db = getAdminDb();
    const createdDocs: any[] = [];

    for (const slotTime of timesToLock) {
      // Check if slot is already occupied
      const existing = await db.collection('bookings')
        .where('date', '==', date)
        .where('time', '==', slotTime)
        .get();

      const activeExisting = existing.docs.find(doc => {
        const s = doc.data().status;
        return s !== 'CANCELLED';
      });

      if (activeExisting) {
        if (timesToLock.length === 1) {
          const clientName = `${activeExisting.data().firstName || ''} ${activeExisting.data().lastName || ''}`.trim() || activeExisting.data().ref || 'another booking';
          return NextResponse.json({
            error: `Conflict: Slot ${slotTime} on ${date} is already occupied by ${clientName}. Please choose an open slot.`
          }, { status: 409 });
        }
        continue;
      }

      const randomRefNum = Math.floor(100000 + Math.random() * 900000);
      const isBlockOnly = isBlocked && !firstName && !phone;
      const docId = `offline_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      const formatPrice = (val: any) => {
        if (!val) return '₦0';
        const num = typeof val === 'number' ? val : parseInt(String(val).replace(/\D/g, ''), 10) || 0;
        return `₦${num.toLocaleString()}`;
      };

      const bookingPayload: any = {
        id: docId,
        ref: isBlockOnly ? `BLK-${randomRefNum}` : `OFF-${randomRefNum}`,
        date,
        time: slotTime,
        status: 'CONFIRMED',
        source: 'OFFLINE',
        isOffline: true,
        isBlocked: isBlockOnly,
        firstName: firstName.trim() || (isBlockOnly ? 'Blocked' : 'Walk-in'),
        lastName: lastName.trim() || (isBlockOnly ? 'Slot' : 'Client'),
        email: email.trim(),
        phone: phone.trim(),
        instagram: instagram.trim().replace(/^@/, ''),
        notes: notes.trim(),
        serviceName: serviceName.trim(),
        items: serviceName.trim()
          ? [{ name: serviceName.trim(), price: formatPrice(total), quantity: 1 }]
          : [{ name: isBlockOnly ? 'Blocked Time Slot' : 'Walk-in / Offline Appointment', price: formatPrice(total), quantity: 1 }],
        total: formatPrice(total),
        createdAt: new Date().toISOString()
      };

      await db.collection('bookings').doc(docId).set(bookingPayload);
      createdDocs.push(bookingPayload);
    }

    if (createdDocs.length === 0) {
      return NextResponse.json({ error: 'All specified slots on this date are already occupied.' }, { status: 409 });
    }

    return NextResponse.json({
      success: true,
      message: `Successfully locked ${createdDocs.length} slot(s).`,
      count: createdDocs.length,
      bookings: createdDocs
    }, { status: 200 });
  } catch (error: any) {
    console.error('POST /api/vendor/calendar Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// DELETE: Unlock a blocked slot / delete an offline booking (single ?id= OR bulk JSON body)
export async function DELETE(request: Request) {
  try {
    const admin = await verifyAdmin();
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const db = getAdminDb();

    // Single slot unlock via query param ?id=...
    if (id) {
      const docRef = db.collection('bookings').doc(id);
      const snap = await docRef.get();

      if (!snap.exists) {
        return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
      }

      await docRef.delete();

      return NextResponse.json({
        success: true,
        message: 'Slot successfully unlocked and available for online booking.'
      }, { status: 200 });
    }

    // Bulk multi-date unlock via JSON body: { entries: Array<{ date: string; times: string[] }>, onlyBlocked?: boolean }
    let body: any = null;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Missing booking ID or bulk unlock entries' }, { status: 400 });
    }

    if (!body || !Array.isArray(body.entries) || body.entries.length === 0) {
      return NextResponse.json({ error: 'Please select at least one date and time slot to unlock.' }, { status: 400 });
    }

    const onlyBlocked = body.onlyBlocked !== false; // default true: protect real client bookings
    const validEntries: Array<{ date: string; times: string[] }> = body.entries
      .filter((e: any) => e && typeof e.date === 'string' && Array.isArray(e.times) && e.times.length > 0)
      .map((e: any) => ({
        date: e.date.trim(),
        times: Array.from(new Set(e.times.map((t: string) => normalizeTimeSlot(t)).filter(Boolean)))
      }))
      .filter((e: any) => e.times.length > 0);

    if (validEntries.length === 0) {
      return NextResponse.json({ error: 'No valid dates/times provided to unlock.' }, { status: 400 });
    }

    const sortedDates = validEntries.map(e => e.date).sort();
    const minDate = sortedDates[0];
    const maxDate = sortedDates[sortedDates.length - 1];

    const targetKeys = new Set<string>();
    validEntries.forEach(entry => {
      entry.times.forEach(t => targetKeys.add(`${entry.date}|${t}`));
    });

    const snap = await db.collection('bookings')
      .where('date', '>=', minDate)
      .where('date', '<=', maxDate)
      .get();

    const docsToDelete: any[] = [];
    const unlockedDates = new Set<string>();
    let protectedCount = 0;

    snap.docs.forEach(doc => {
      const d = doc.data();
      if (!d.date || !d.time || d.status === 'CANCELLED') return;
      const key = `${d.date}|${normalizeTimeSlot(d.time)}`;
      if (!targetKeys.has(key)) return;

      if (onlyBlocked && !d.isBlocked) {
        protectedCount++;
        return;
      }

      docsToDelete.push(doc.ref);
      unlockedDates.add(d.date);
    });

    if (docsToDelete.length === 0) {
      return NextResponse.json({
        success: true,
        count: 0,
        protectedCount,
        message: protectedCount > 0
          ? `No locked slots found to unlock (${protectedCount} real client booking(s) were protected).`
          : 'No locked slots found on the selected dates/times.'
      }, { status: 200 });
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < docsToDelete.length; i += CHUNK_SIZE) {
      const batch = db.batch();
      docsToDelete.slice(i, i + CHUNK_SIZE).forEach(ref => batch.delete(ref));
      await batch.commit();
    }

    return NextResponse.json({
      success: true,
      count: docsToDelete.length,
      datesCount: unlockedDates.size,
      protectedCount,
      message: protectedCount > 0
        ? `Unlocked ${docsToDelete.length} slot(s) across ${unlockedDates.size} date(s). (${protectedCount} real client booking(s) protected)`
        : `Successfully unlocked ${docsToDelete.length} slot(s) across ${unlockedDates.size} date(s).`
    }, { status: 200 });
  } catch (error: any) {
    console.error('DELETE /api/vendor/calendar Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// PATCH: Update details of an existing booking with strict conflict detection
export async function PATCH(request: Request) {
  try {
    const admin = await verifyAdmin();
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const {
      id,
      date,
      time,
      firstName,
      lastName,
      email,
      phone,
      instagram,
      serviceName,
      total,
      notes,
      isBlocked,
      status
    } = body;

    if (!id) {
      return NextResponse.json({ error: 'Missing booking ID' }, { status: 400 });
    }

    const db = getAdminDb();
    const docRef = db.collection('bookings').doc(id);
    const snap = await docRef.get();

    if (!snap.exists) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }

    const currentData = snap.data() || {};
    const targetDate = date ? date.trim() : currentData.date;
    const targetTime = time ? time.trim() : currentData.time;

    const normalizedSlotTime = targetTime ? normalizeTimeSlot(targetTime) : targetTime;

    // CONFLICT CHECK:
    // If date or time is set or changing, verify no other active booking occupies that slot
    if (targetDate && normalizedSlotTime) {
      const isMovingDateTime = targetDate !== currentData.date || normalizedSlotTime !== normalizeTimeSlot(currentData.time || '');
      
      // If moving slot, check if destination is in past or taken
      if (isMovingDateTime) {
        if (date) {
          const today = new Date();
          const pad = (n: number) => n.toString().padStart(2, '0');
          const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
          if (targetDate < todayStr) {
            return NextResponse.json({ error: 'Cannot reschedule booking to a past date.' }, { status: 400 });
          }
        }

        const conflictSnap = await db.collection('bookings')
          .where('date', '==', targetDate)
          .get();

        const conflictingDoc = conflictSnap.docs.find(doc => {
          if (doc.id === id) return false;
          const d = doc.data();
          return d.status !== 'CANCELLED' && normalizeTimeSlot(d.time || '') === normalizedSlotTime;
        });

        if (conflictingDoc) {
          const cData = conflictingDoc.data();
          const clientName = `${cData.firstName || ''} ${cData.lastName || ''}`.trim() || cData.ref || 'another client';
          return NextResponse.json({
            error: `Conflict: Slot ${normalizedSlotTime} on ${targetDate} is already booked by ${clientName}. Please choose an open slot.`
          }, { status: 409 });
        }
      }
    }

    const formatPrice = (val: any) => {
      if (!val) return '₦0';
      const num = typeof val === 'number' ? val : parseInt(String(val).replace(/\D/g, ''), 10) || 0;
      return `₦${num.toLocaleString()}`;
    };

    const updatePayload: any = {
      updatedAt: new Date().toISOString()
    };

    if (date !== undefined) updatePayload.date = targetDate;
    if (time !== undefined) updatePayload.time = normalizedSlotTime;
    if (firstName !== undefined) updatePayload.firstName = firstName.trim();
    if (lastName !== undefined) updatePayload.lastName = lastName.trim();
    if (email !== undefined) updatePayload.email = email.trim();
    if (phone !== undefined) updatePayload.phone = phone.trim();
    if (instagram !== undefined) updatePayload.instagram = instagram.trim().replace(/^@/, '');
    if (notes !== undefined) updatePayload.notes = notes.trim();
    if (status !== undefined) updatePayload.status = status;
    if (isBlocked !== undefined) updatePayload.isBlocked = isBlocked;

    if (serviceName !== undefined) {
      updatePayload.serviceName = serviceName.trim();
      const currentPrice = total !== undefined ? formatPrice(total) : (currentData.total || '₦0');
      updatePayload.items = [{
        name: serviceName.trim() || (isBlocked ? 'Blocked Time Slot' : 'Appointment'),
        price: currentPrice,
        quantity: 1
      }];
    }

    if (total !== undefined) {
      updatePayload.total = formatPrice(total);
    }

    await docRef.update(updatePayload);

    return NextResponse.json({
      success: true,
      message: 'Booking updated successfully.',
      updated: { id, date: targetDate, time: normalizedSlotTime }
    }, { status: 200 });
  } catch (error: any) {
    console.error('PATCH /api/vendor/calendar Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// PUT: Toggle the 5:00 PM <-> 6:00 PM buffer slot per date or globally
export async function PUT(request: Request) {
  try {
    const admin = await verifyAdmin();
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { mode, date, enabled } = body as { mode: 'date' | 'global'; date?: string; enabled: boolean };

    if (typeof enabled !== 'boolean') {
      return NextResponse.json({ error: 'enabled boolean is required' }, { status: 400 });
    }

    const db = getAdminDb();
    const configRef = db.collection('storefront_config').doc('main');

    if (mode === 'global') {
      await configRef.set({ bufferSlot6PmGlobal: enabled }, { merge: true });
      return NextResponse.json({
        success: true,
        bufferSlot6PmGlobal: enabled,
        message: enabled
          ? 'Global 5:00 PM -> 6:00 PM switch enabled.'
          : 'Global 5:00 PM -> 6:00 PM switch turned off.'
      }, { status: 200 });
    }

    if (mode === 'date' && date) {
      await configRef.set({ bufferSlot6PmDates: { [date]: enabled } }, { merge: true });
      return NextResponse.json({
        success: true,
        date,
        enabled,
        message: enabled
          ? `Switched 5:00 PM to 6:00 PM on ${date}.`
          : `Restored 5:00 PM slot (6:00 PM hidden) on ${date}.`
      }, { status: 200 });
    }

    return NextResponse.json({ error: 'Invalid toggle parameters' }, { status: 400 });
  } catch (error: any) {
    console.error('PUT /api/vendor/calendar Error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
