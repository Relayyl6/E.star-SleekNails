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

    // Disallow creating bookings or locking slots on past dates
    const today = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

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

// DELETE: Unlock a blocked slot / delete an offline booking
export async function DELETE(request: Request) {
  try {
    const admin = await verifyAdmin();
    if (!admin) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Missing booking ID' }, { status: 400 });
    }

    const db = getAdminDb();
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
