'use client';

import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { useSettings } from '@/context/SettingsContext';
import { BUFFER_6PM_SLOT, isFivePmSlot } from '@/lib/timeSlots';

export default function VendorDashboardPage() {
  const { settings } = useSettings();
  const [bookings, setBookings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedBooking, setSelectedBooking] = useState<any | null>(null);

  const [showExportModal, setShowExportModal] = useState(false);
  const [exportConfig, setExportConfig] = useState({
    startDate: '',
    endDate: '',
    status: 'ALL', // ALL, PENDING, CONFIRMED, WAITLIST, CANCELLED
    sortBy: 'date' // date, price
  });

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfig, setDeleteConfig] = useState({
    startDate: '',
    endDate: '',
    status: 'ALL'
  });
  const [isDeleting, setIsDeleting] = useState(false);

  // Edit / Reschedule Modal State
  const [showEditModal, setShowEditModal] = useState(false);
  const [editFormData, setEditFormData] = useState({
    id: '',
    date: '',
    time: '',
    firstName: '',
    lastName: '',
    phone: '',
    email: '',
    instagram: '',
    notes: ''
  });
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const todayStr = (() => {
    const pad = (n: number) => n.toString().padStart(2, '0');
    const today = new Date();
    return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  })();

  const handleOpenEditModal = (b: any) => {
    setEditFormData({
      id: b.id,
      date: b.date || '',
      time: b.time || '12:00 PM',
      firstName: b.firstName || '',
      lastName: b.lastName || '',
      phone: b.phone || '',
      email: b.email || '',
      instagram: b.instagram || '',
      notes: b.notes || ''
    });
    setShowEditModal(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingEdit(true);
    try {
      const res = await fetch('/api/vendor/calendar', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editFormData)
      });
      const data = await res.json();
      if (res.ok) {
        toast.success('Booking updated successfully');
        setShowEditModal(false);
        if (selectedBooking && selectedBooking.id === editFormData.id) {
          setSelectedBooking((prev: any) => ({ ...prev, ...editFormData }));
        }
        fetchBookings();
      } else {
        toast.error(data.error || 'Failed to update booking');
      }
    } catch (e) {
      console.error(e);
      toast.error('Network error updating booking');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const fetchBookings = async () => {
    try {
      const [bookingsRes, waitlistRes] = await Promise.all([
        fetch(`/api/bookings?type=full&_t=${Date.now()}`),
        fetch(`/api/waitlist?_t=${Date.now()}`)
      ]);

      let allData: any[] = [];
      
      if (bookingsRes.ok) {
        const bookingsData = await bookingsRes.json();
        // Exclude internal blocked-time slots from the bookings overview & pipeline (managed on Calendar)
        const realBookings = (Array.isArray(bookingsData) ? bookingsData : []).filter(
          (b: any) => !b.isBlocked && !b.ref?.startsWith('BLK-') && !(b.firstName === 'Blocked' && b.lastName === 'Slot')
        );
        allData = [...allData, ...realBookings];
      }
      
      if (waitlistRes.ok) {
        const waitlistData = await waitlistRes.json();
        allData = [...allData, ...waitlistData.map((w: any) => ({ ...w, isWaitlist: true, status: 'WAITLIST' }))];
      }
      
      // Sort by when it was booked (most recent first)
      const sorted = allData.sort((a: any, b: any) => {
        const dateA = new Date(a.createdAt || a.date).getTime();
        const dateB = new Date(b.createdAt || b.date).getTime();
        return dateB - dateA;
      });
      
      setBookings(sorted);
    } catch (error) {
      console.error("Error fetching bookings:", error);
      toast.error('Failed to load bookings');
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchBookings();
  }, []);

  const updateBookingStatus = async (id: string, newStatus: string, currentStatus?: string) => {
    if (newStatus === 'CANCELLED') {
      if (!window.confirm("Are you sure you want to cancel this booking? An email will be sent to the client.")) return;
    }
    try {
      if (currentStatus === 'WAITLIST' && newStatus === 'CANCELLED') {
        // Waitlist entries are simply deleted
        const res = await fetch(`/api/waitlist?id=${id}`, { method: 'DELETE' });
        if (res.ok) {
          toast.success('Removed from waitlist');
          fetchBookings();
        } else {
          toast.error('Failed to remove from waitlist');
        }
        return;
      }
      
      const isConfirming = newStatus === 'CONFIRMED';
      const toastId = toast.loading(isConfirming ? 'Confirming payment & sending official receipt...' : 'Updating booking status...');

      const res = await fetch('/api/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status: newStatus })
      });
      
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        toast.error(errData.error || 'Failed to update booking status', { id: toastId });
        return;
      }
      
      toast.success(isConfirming 
        ? 'Booking confirmed! Official receipt and calendar invite sent to customer and studio.' 
        : `Booking marked as ${newStatus}`, { id: toastId });
      fetchBookings(); // Refresh the list
    } catch (error) {
      console.error(error);
      toast.error('Failed to update booking status');
    }
  };

  const deleteBooking = async (id: string, isWaitlist: boolean = false) => {
    if (!window.confirm("Are you sure you want to permanently delete this booking? This action cannot be undone.")) return;
    
    try {
      if (isWaitlist) {
        const res = await fetch(`/api/waitlist?id=${id}`, { method: 'DELETE' });
        if (res.ok) {
          toast.success('Waitlist entry deleted');
          fetchBookings();
        } else toast.error('Failed to delete waitlist entry');
        return;
      }

      const res = await fetch(`/api/bookings?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        toast.success('Booking deleted permanently');
        fetchBookings();
      } else {
        toast.error('Failed to delete booking');
      }
    } catch (error) {
      console.error(error);
      toast.error('An error occurred');
    }
  };

  const [sendingReceipt, setSendingReceipt] = useState(false);
  const [pushingBookingId, setPushingBookingId] = useState<string | null>(null);

  const handlePushTo6Pm = async (booking: any) => {
    const clientLabel = `${booking.firstName || ''} ${booking.lastName || ''}`.trim() || booking.ref || 'this booking';
    if (!window.confirm(`Push ${clientLabel} from 05:00 PM to 06:00 PM?\n\nThis will move their start time to 6:00 PM, close the 5:00 PM slot on ${booking.date} so nobody else grabs it, and automatically email the client.`)) {
      return;
    }

    setPushingBookingId(booking.id);
    const toastId = toast.loading('Shifting booking to 6:00 PM & notifying client...');
    try {
      const res = await fetch('/api/vendor/push-to-6pm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: booking.id }),
      });
      const data = await res.json();
      if (res.ok) {
        toast.success(data.message || 'Booking shifted to 6:00 PM!', {
          id: toastId,
          duration: 8000,
          action: data.whatsappUrl
            ? {
                label: 'WhatsApp Client',
                onClick: () => window.open(data.whatsappUrl, '_blank'),
              }
            : undefined,
        });
        if (selectedBooking && selectedBooking.id === booking.id) {
          setSelectedBooking((prev: any) => ({ ...prev, time: BUFFER_6PM_SLOT }));
        }
        fetchBookings();
      } else {
        toast.error(data.error || 'Failed to shift booking', { id: toastId });
      }
    } catch {
      toast.error('Network error shifting booking', { id: toastId });
    } finally {
      setPushingBookingId(null);
    }
  };

  const sendReceipt = async (bookingId: string) => {
    setSendingReceipt(true);
    const toastId = toast.loading('Sending receipt...');
    try {
      const res = await fetch('/api/bookings/receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId })
      });
      
      if (!res.ok) {
        toast.error('Failed to send receipt', { id: toastId });
      } else {
        toast.success('Receipt sent successfully!', { id: toastId });
      }
    } catch (error) {
      toast.error('Failed to send receipt', { id: toastId });
    }
    setSendingReceipt(false);
  };

  const formatBookingTotal = (b: any) => {
    if (!b) return '₦0';
    let totalStr = String(b.total || '0').trim();
    if (!totalStr.includes('₦') && !isNaN(Number(totalStr.replace(/[^\d]/g, '')))) {
      const num = parseInt(totalStr.replace(/[^\d]/g, ''), 10) || 0;
      totalStr = `₦${num.toLocaleString()}`;
    }
    const hasPlus = b.items?.some((item: any) => 
      item.price?.includes('+') || 
      (item.selectedExtras && item.selectedExtras.length > 0) || 
      item.name?.toLowerCase().includes('freestyle') || 
      item.name?.toLowerCase().includes('custom') ||
      item.selectedDesign?.hasPlus
    );
    if (hasPlus && !totalStr.includes('+')) {
      totalStr += '+';
    }
    return totalStr;
  };

  const handleDownloadDocument = (booking: any) => {
    const isPending = !booking.status || booking.status?.toUpperCase() === 'PENDING' || booking.status?.toUpperCase() === 'PENDING_VERIFICATION';
    const docTitle = booking.status?.toUpperCase() === 'COMPLETED' ? 'OFFICIAL RECEIPT' : isPending ? 'PAYMENT REQUEST' : 'INVOICE';
    
    const invoiceHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="UTF-8">
          <title>${docTitle} - ${booking.ref || booking.id}</title>
          <style>
            body { font-family: sans-serif; padding: 40px; color: #333; max-width: 800px; margin: 0 auto; }
            .header { border-bottom: 2px solid #1A1414; padding-bottom: 20px; margin-bottom: 30px; display: flex; justify-content: space-between; }
            h1 { margin: 0; color: #1A1414; }
            .text-right { text-align: right; }
            table { width: 100%; border-collapse: collapse; margin-top: 30px; }
            th, td { padding: 12px; text-align: left; border-bottom: 1px solid #eee; }
            th { background-color: #f9f9f9; color: #666; font-size: 12px; text-transform: uppercase; }
            .total-row td { font-weight: bold; border-top: 2px solid #333; }
            .status { padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: bold; background: #eee; }
            .flex-between { display: flex; justify-content: space-between; }
            @media print {
              body { padding: 0; }
              button { display: none; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <h1>${docTitle}</h1>
              <p>Reference: <strong>${booking.ref || booking.id}</strong></p>
              <p>Date Issued: ${new Date().toLocaleDateString()}</p>
            </div>
            <div class="text-right">
              <h2 style="margin:0;">E.star SleekNails</h2>
              <p>Status: <span class="status" style="${booking.status?.toUpperCase() === 'COMPLETED' ? 'color: green;' : ''}">${booking.status || 'PENDING'}</span></p>
            </div>
          </div>
          
          <div class="flex-between">
            <div>
              <p style="color: #666; margin-bottom: 4px; font-size: 12px; text-transform: uppercase;">Bill To</p>
              <p style="margin: 0; font-weight: bold;">${booking.firstName} ${booking.lastName}</p>
              <p style="margin: 4px 0;">${booking.email}</p>
              <p style="margin: 0;">${booking.phone}</p>
            </div>
            <div class="text-right">
              <p style="color: #666; margin-bottom: 4px; font-size: 12px; text-transform: uppercase;">Service Details</p>
              <p style="margin: 0;">Date: <strong>${new Date(booking.date + "T12:00:00").toLocaleDateString()}</strong></p>
              <p style="margin: 4px 0;">Time: <strong>${booking.time || 'N/A'}</strong></p>
            </div>
          </div>
          
          <table>
            <thead>
              <tr>
                <th>Service Description</th>
                <th>Qty</th>
                <th style="text-align: right;">Amount</th>
              </tr>
            </thead>
            <tbody>
              ${booking.items?.map((item: any) => `
                <tr>
                  <td>
                    <div style="font-weight: bold;">${item.name}</div>
                    <div style="font-size: 11px; color: #666; margin-top: 4px;">
                      ${item.selectedLength ? `<div>&bull; Length: ${item.selectedLength.name} (+₦${Number(item.selectedLength.price).toLocaleString()})</div>` : ''}
                      ${item.selectedDesign ? `<div>&bull; Design: ${item.selectedDesign.name} (+₦${Number(item.selectedDesign.price).toLocaleString()})</div>` : ''}
                      ${item.selectedExtras?.map((e: any) => `<div>&bull; Extra: ${e.name} (+₦${Number(e.price).toLocaleString()})</div>`).join('') || ''}
                    </div>
                  </td>
                  <td style="vertical-align: top;">${item.quantity || 1}</td>
                  <td style="text-align: right; vertical-align: top;">${item.price}</td>
                </tr>
              `).join('') || `<tr><td>Custom Service</td><td>1</td><td style="text-align: right;">-</td></tr>`}
              <tr class="total-row">
                <td colspan="2" style="text-align: right; padding-top: 20px;">${booking.status?.toUpperCase() === 'COMPLETED' ? 'Total Paid:' : 'Total Amount:'}</td>
                <td style="text-align: right; font-size: 18px; padding-top: 20px;">${formatBookingTotal(booking)}</td>
              </tr>
            </tbody>
          </table>
          
          ${isPending ? `
          <div style="margin-top: 40px; padding: 20px; background-color: #f9f9f9; border-left: 4px solid #1A1414;">
            <h3 style="margin-top: 0; color: #1A1414; font-size: 14px; text-transform: uppercase;">Payment Instructions</h3>
            <p style="margin: 0; font-size: 13px; line-height: 1.5; white-space: pre-wrap;">Please transfer your payment to the following account to confirm your booking:<br/><br/><strong>${settings?.bankDetails?.trim() ? settings.bankDetails : 'Moniepoint MFB\\n7049022919\\nE.star Sleeknails Luxury Studio - E_star Sleeknails'}</strong></p>
          </div>
          ` : ''}
          
          <div style="margin-top: 60px; font-size: 12px; color: #666; text-align: center;">
            <p>Thank you for choosing E.star SleekNails.</p>
            <p>If you have any questions about this document, please contact us.</p>
          </div>
          
          <script>
            window.onload = function() { window.print(); }
          </script>
        </body>
      </html>
    `;
    const blob = new Blob([invoiceHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank');
  };

  const handleBulkDelete = async () => {
    if (!window.confirm("Are you SURE you want to permanently delete these bookings? This cannot be undone!")) return;
    setIsDeleting(true);
    const toastId = toast.loading('Deleting bookings...');
    try {
      const res = await fetch('/api/bookings/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(deleteConfig)
      });
      const data = await res.json();
      
      if (res.ok) {
        toast.success(`Deleted ${data.count} bookings successfully!`, { id: toastId });
        setShowDeleteModal(false);
        fetchBookings();
      } else {
        toast.error(data.error || 'Failed to delete bookings', { id: toastId });
      }
    } catch (error) {
      console.error(error);
      toast.error('An error occurred during deletion', { id: toastId });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleExportCSV = () => {
    let filtered = [...bookings];

    // Filter by Date
    if (exportConfig.startDate) {
      filtered = filtered.filter(b => new Date(b.date) >= new Date(exportConfig.startDate));
    }
    if (exportConfig.endDate) {
      filtered = filtered.filter(b => new Date(b.date) <= new Date(exportConfig.endDate));
    }

    // Filter by Status
    if (exportConfig.status !== 'ALL') {
      if (exportConfig.status === 'PENDING') {
        filtered = filtered.filter(b => !b.status || b.status.toUpperCase() === 'PENDING' || b.status.toUpperCase() === 'PENDING_VERIFICATION');
      } else {
        filtered = filtered.filter(b => b.status === exportConfig.status);
      }
    }

    // Sort
    if (exportConfig.sortBy === 'price') {
      filtered.sort((a, b) => {
        const priceA = parseInt(String(a.total || '0').replace(/\D/g, '')) || 0;
        const priceB = parseInt(String(b.total || '0').replace(/\D/g, '')) || 0;
        return priceB - priceA;
      });
    }

    if (filtered.length === 0) {
      toast.error("No bookings match these filters.");
      return;
    }

    // Generate CSV with UTF-8 BOM (\uFEFF) to guarantee Excel, Google Sheets & Numbers display symbols correctly
    const headers = [
      'Booking ID',
      'First Name',
      'Last Name',
      'Email',
      'Phone',
      'Instagram',
      'Date',
      'Time',
      'Services',
      'Currency',
      'Amount',
      'Total Price',
      'Status',
      'Booked At'
    ];

    const escapeCsv = (val: any) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const rows = filtered.map(b => {
      const rawPrice = parseInt(String(b.total || '0').replace(/\D/g, ''), 10) || 0;
      const formattedTotal = formatBookingTotal(b);

      return [
        escapeCsv(b.ref || b.id),
        escapeCsv(b.firstName || ''),
        escapeCsv(b.lastName || ''),
        escapeCsv(b.email || ''),
        escapeCsv(b.phone || ''),
        escapeCsv(b.instagram ? (b.instagram.startsWith('@') ? b.instagram : `@${b.instagram}`) : ''),
        escapeCsv(b.date || ''),
        escapeCsv(b.time || ''),
        escapeCsv(b.items?.map((i: any) => i.name).join(', ') || b.serviceName || 'Custom Service'),
        escapeCsv('NGN'),
        rawPrice,
        escapeCsv(formattedTotal),
        escapeCsv(b.status || 'PENDING'),
        escapeCsv(b.createdAt ? new Date(b.createdAt).toLocaleString() : '')
      ];
    });

    const csvContent = '\uFEFF' + [
      headers.map(h => escapeCsv(h)).join(','),
      ...rows.map(row => row.join(','))
    ].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `bookings_export_${new Date().getTime()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    
    setShowExportModal(false);
    toast.success(`Exported ${filtered.length} bookings successfully.`);
  };

  return (
    <div className="bg-white min-h-full p-6 md:p-10 shadow-sm border border-black/5">
      <div className="flex flex-row justify-between items-start md:items-center mb-8 gap-4">
        <h1 className="text-3xl font-serif text-[#1A1414]">Overview</h1>
        <div className="flex gap-2">
          <button 
            onClick={() => setShowDeleteModal(true)}
            className="px-5 py-2.5 bg-red-50 text-red-600 border border-red-200 rounded-xl text-sm font-bold hover:bg-red-100 transition-colors flex items-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
            Bulk Delete
          </button>
          <button 
            onClick={() => setShowExportModal(true)}
            className="px-5 py-2.5 bg-[#1A1414] text-white rounded-xl text-sm font-bold hover:bg-black transition-colors flex items-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
            Export CSV
          </button>
        </div>
      </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-6 mb-10">
          <div className="p-6 border border-gray-100 rounded-2xl bg-gray-50 flex flex-col justify-center">
            <p className="text-base md:text-lg font-semibold text-gray-600 mb-2">Total Bookings</p>
            <p className="text-4xl md:text-5xl font-bold text-gray-900">{bookings.length}</p>
          </div>
          <div className="p-6 border border-gray-100 rounded-2xl bg-gray-50 flex flex-col justify-center">
            <p className="text-base md:text-lg font-semibold text-gray-600 mb-2">Pending</p>
            <p className="text-4xl md:text-5xl font-bold text-gray-900">{bookings.filter(b => !b.status || b.status.toUpperCase() === 'PENDING' || b.status.toUpperCase() === 'PENDING_VERIFICATION').length}</p>
          </div>
          <div className="p-6 border border-gray-100 rounded-2xl bg-gray-50 flex flex-col justify-center">
            <p className="text-base md:text-lg font-semibold text-gray-600 mb-2">Upcoming</p>
            <p className="text-4xl md:text-5xl font-bold text-gray-900">{bookings.filter(b => b.status?.toUpperCase() === 'CONFIRMED').length}</p>
          </div>
          <div className="p-6 border border-gray-100 rounded-2xl bg-gray-50 flex flex-col justify-center">
            <p className="text-base md:text-lg font-semibold text-gray-600 mb-2">Waitlist</p>
            <p className="text-4xl md:text-5xl font-bold text-gray-900">{bookings.filter(b => b.status?.toUpperCase() === 'WAITLIST').length}</p>
          </div>
          <div className="p-6 border border-gray-100 rounded-2xl bg-gray-50 flex flex-col justify-center">
            <p className="text-base md:text-lg font-semibold text-gray-600 mb-2">Completed</p>
            <p className="text-4xl md:text-5xl font-bold text-gray-900">{bookings.filter(b => b.status?.toUpperCase() === 'COMPLETED').length}</p>
          </div>
          <div className="p-6 border border-gray-100 rounded-2xl bg-gray-50 flex flex-col justify-center">
            <p className="text-base md:text-lg font-semibold text-gray-600 mb-2">Cancelled</p>
            <p className="text-4xl md:text-5xl font-bold text-gray-900">{bookings.filter(b => b.status?.toUpperCase() === 'CANCELLED').length}</p>
          </div>
        </div>

      <h2 className="text-xl font-bold mb-6 text-[#1A1414]">Recent Bookings Pipeline</h2>
      
      {loading ? (
        <div className="py-20 flex justify-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#1A1414]"></div>
        </div>
      ) : bookings.length === 0 ? (
        <div className="text-center py-20 bg-gray-50 rounded-2xl border border-dashed border-gray-200">
          <p className="text-gray-500 font-medium">No bookings found in the pipeline.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {bookings.map(booking => {
            const isConfirmed = booking.status?.toUpperCase() === 'CONFIRMED';
            const isWaitlist = booking.status?.toUpperCase() === 'WAITLIST';
            const isPendingVerification = booking.status?.toUpperCase() === 'PENDING_VERIFICATION';
            
            return (
              <div 
                key={booking.id} 
                onClick={() => setSelectedBooking(booking)}
                className="bg-white border border-gray-100 rounded-2xl p-5 hover:border-black/10 hover:shadow-md transition-all flex flex-col md:flex-row md:justify-between items-start md:items-center gap-4 cursor-pointer"
              >
                
                {/* 1. Customer Info */}
                <div className="flex items-center gap-3 w-full md:w-1/4">
                  <div className="w-10 h-10 md:w-12 md:h-12 bg-primary/10 text-primary rounded-full flex items-center justify-center font-bold text-base md:text-lg shrink-0">
                    {booking.firstName?.[0] || 'W'}{booking.lastName?.[0] || ''}
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-gray-900 text-sm md:text-base leading-tight truncate">
                      {booking.firstName ? `${booking.firstName} ${booking.lastName}` : 'Waitlist User'}
                    </h3>
                    <a href={`mailto:${booking.email}`} onClick={e => e.stopPropagation()} className="text-xs text-gray-500 hover:text-primary transition-colors line-clamp-1 truncate block">{booking.email}</a>
                    {booking.phone && <p className="text-xs text-gray-400 mt-0.5">{booking.phone}</p>}
                  </div>
                  {/* Status Pill (Visible top-right on mobile) */}
                  <div className="md:hidden ml-auto flex items-center gap-1.5">
                      <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wide uppercase ${
                        booking.status?.toUpperCase() === 'COMPLETED' ? 'bg-black text-white' :
                        isConfirmed ? 'bg-green-100 text-green-700' : 
                        isWaitlist ? 'bg-yellow-100 text-yellow-700' : 
                        isPendingVerification ? 'bg-amber-100 text-amber-800' :
                        'bg-gray-100 text-gray-700'
                      }`}>
                        {isPendingVerification ? 'PENDING (VERIFY)' : (booking.status || 'PENDING')}
                      </span>
                      {(booking.status?.toUpperCase() === 'CANCELLED' || isWaitlist) && (
                        <button
                          onClick={(e) => { e.stopPropagation(); deleteBooking(booking.id, isWaitlist); }}
                          className="p-1 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded transition-colors"
                          title="Delete permanently"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                        </button>
                      )}
                    </div>
                </div>

                {/* Mobile Grid Wrapper for 2 & 3 */}
                <div className="grid grid-cols-2 md:flex md:w-2/4 md:justify-between gap-4 w-full bg-gray-50 md:bg-transparent p-3 md:p-0 rounded-xl">
                  {/* 2. Date & Time */}
                  <div className="flex flex-col justify-center w-full min-w-0">
                    <div className="flex items-center gap-1.5 mb-1 text-gray-700">
                      <svg className="w-4 h-4 text-gray-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                      <span className="text-xs md:text-sm font-bold truncate">
                        {new Date(booking.date + "T12:00:00").toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                      </span>
                    </div>
                    {booking.time && (
                      <div className="flex items-center gap-1.5 text-gray-600">
                        <svg className="w-4 h-4 text-gray-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                        <span className="text-xs md:text-sm">{booking.time}</span>
                      </div>
                    )}
                  </div>

                  {/* 3. Services & Price */}
                  <div className="flex flex-col justify-center border-l md:border-none border-gray-200 pl-4 md:pl-0 w-full min-w-0">
                    <p className="text-xs md:text-sm font-medium text-gray-800 line-clamp-1 mb-1 truncate">
                      {booking.items?.map((item: any) => item.name).join(', ') || (isWaitlist ? 'Waitlist Request' : 'Custom')}
                    </p>
                    <p className="text-sm md:text-base font-bold text-primary">{isWaitlist ? '-' : formatBookingTotal(booking)}</p>
                  </div>
                </div>

                {/* 4. Status & Actions */}
                <div className="flex flex-row md:flex-col items-center md:items-end justify-between md:justify-center w-full md:w-1/4 gap-3 mt-2 md:mt-0 pt-3 md:pt-0 border-t md:border-none border-gray-100">
                  <div className="hidden md:flex items-center gap-2">
                      <span className={`px-3 py-1 rounded-full text-xs font-bold tracking-wide uppercase ${
                        booking.status?.toUpperCase() === 'COMPLETED' ? 'bg-black text-white' :
                        isConfirmed ? 'bg-green-100 text-green-700' : 
                        isWaitlist ? 'bg-yellow-100 text-yellow-700' : 
                        isPendingVerification ? 'bg-amber-100 text-amber-800' :
                        'bg-gray-100 text-gray-700'
                      }`}>
                        {isPendingVerification ? 'PENDING (VERIFY)' : (booking.status || 'PENDING')}
                      </span>
                      {(booking.status?.toUpperCase() === 'CANCELLED' || isWaitlist) && (
                        <button
                          onClick={(e) => { e.stopPropagation(); deleteBooking(booking.id, isWaitlist); }}
                          className="p-1.5 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors"
                          title="Delete permanently"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                        </button>
                      )}
                    </div>
                  
                  <div className="flex flex-wrap gap-2 w-full md:w-auto md:justify-end">
                    {isFivePmSlot(booking.time || '') &&
                      booking.status?.toUpperCase() !== 'CANCELLED' &&
                      booking.status?.toUpperCase() !== 'COMPLETED' &&
                      !isWaitlist &&
                      !booking.isBlocked && (
                        <button
                          onClick={(e) => { e.stopPropagation(); handlePushTo6Pm(booking); }}
                          disabled={pushingBookingId === booking.id}
                          className="flex-1 md:flex-none px-3 py-2 md:py-1.5 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 rounded-lg text-xs font-bold transition-colors text-center whitespace-nowrap disabled:opacity-50"
                          title="Move 5:00 PM booking to 6:00 PM, close 5:00 PM, and email client"
                        >
                          {pushingBookingId === booking.id ? 'Pushing...' : 'Push to 6:00 PM →'}
                        </button>
                      )}
                    {(booking.status?.toUpperCase() === 'PENDING' || booking.status?.toUpperCase() === 'PENDING_VERIFICATION') && (
                      <button 
                        onClick={(e) => { e.stopPropagation(); updateBookingStatus(booking.id, 'CONFIRMED'); }}
                        className="flex-1 md:flex-none px-4 py-2 md:px-3 md:py-1.5 bg-green-50 text-green-700 hover:bg-green-100 rounded-lg text-sm font-bold transition-colors text-center"
                      >
                        Confirm
                      </button>
                    )}
                    {booking.status?.toUpperCase() === 'CONFIRMED' && (
                      <button 
                        onClick={(e) => { e.stopPropagation(); updateBookingStatus(booking.id, 'COMPLETED'); }}
                        className="flex-1 md:flex-none px-4 py-2 md:px-3 md:py-1.5 bg-[#1A1414] text-white hover:bg-black rounded-lg text-sm font-bold transition-colors text-center"
                      >
                        Receipt
                      </button>
                    )}
                    {booking.status?.toUpperCase() !== 'CANCELLED' && booking.status?.toUpperCase() !== 'COMPLETED' && (
                      <button 
                        onClick={(e) => { e.stopPropagation(); updateBookingStatus(booking.id, 'CANCELLED', booking.status); }}
                        className="flex-1 md:flex-none px-4 py-2 md:px-3 md:py-1.5 bg-gray-50 text-gray-500 hover:bg-red-50 hover:text-red-600 rounded-lg text-sm font-bold transition-colors text-center"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
                
              </div>
            );
          })}
        </div>
      )}

      {/* Export Modal */}
      {showExportModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl relative">
            <button 
              onClick={() => setShowExportModal(false)}
              className="absolute top-6 right-6 text-gray-400 hover:text-black"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>

            <h2 className="text-2xl font-bold mb-6 font-serif">Export Bookings</h2>
            
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Start Date</label>
                  <input 
                    type="date" 
                    value={exportConfig.startDate}
                    onChange={e => setExportConfig({...exportConfig, startDate: e.target.value})}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 focus:border-black outline-none" 
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">End Date</label>
                  <input 
                    type="date" 
                    value={exportConfig.endDate}
                    onChange={e => setExportConfig({...exportConfig, endDate: e.target.value})}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 focus:border-black outline-none" 
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Filter Status</label>
                <select 
                  value={exportConfig.status}
                  onChange={e => setExportConfig({...exportConfig, status: e.target.value})}
                  className="w-full border border-gray-200 rounded-xl px-4 py-2.5 focus:border-black outline-none appearance-none bg-white"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="COMPLETED">Completed (Receipts)</option>
                  <option value="CONFIRMED">Confirmed</option>
                  <option value="PENDING">Pending</option>
                  <option value="WAITLIST">Waitlist</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Sort CSV By</label>
                <select 
                  value={exportConfig.sortBy}
                  onChange={e => setExportConfig({...exportConfig, sortBy: e.target.value})}
                  className="w-full border border-gray-200 rounded-xl px-4 py-2.5 focus:border-black outline-none appearance-none bg-white"
                >
                  <option value="date">Date (Newest First)</option>
                  <option value="price">Price (Highest First)</option>
                </select>
              </div>

              <button 
                onClick={handleExportCSV}
                className="w-full py-3.5 bg-primary text-white rounded-xl font-bold mt-4 hover:bg-[#E06633]/90 transition-colors"
              >
                Download CSV
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl relative">
            <button 
              onClick={() => !isDeleting && setShowDeleteModal(false)}
              className="absolute top-6 right-6 text-gray-400 hover:text-black"
              disabled={isDeleting}
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>

            <h2 className="text-2xl font-bold mb-2 font-serif text-red-600">Bulk Delete Bookings</h2>
            <p className="text-sm text-gray-500 mb-6">Permanently delete bookings matching these filters. This action cannot be undone.</p>
            
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Start Date</label>
                  <input 
                    type="date" 
                    value={deleteConfig.startDate}
                    onChange={e => setDeleteConfig({...deleteConfig, startDate: e.target.value})}
                    disabled={isDeleting}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 focus:border-black outline-none" 
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">End Date</label>
                  <input 
                    type="date" 
                    value={deleteConfig.endDate}
                    onChange={e => setDeleteConfig({...deleteConfig, endDate: e.target.value})}
                    disabled={isDeleting}
                    className="w-full border border-gray-200 rounded-xl px-4 py-2.5 focus:border-black outline-none" 
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">Filter Status</label>
                <select 
                  value={deleteConfig.status}
                  onChange={e => setDeleteConfig({...deleteConfig, status: e.target.value})}
                  disabled={isDeleting}
                  className="w-full border border-gray-200 rounded-xl px-4 py-2.5 focus:border-black outline-none appearance-none bg-white"
                >
                  <option value="ALL">All Statuses (DANGEROUS)</option>
                  <option value="CANCELLED">Cancelled</option>
                  <option value="COMPLETED">Completed (Receipts)</option>
                  <option value="PENDING">Pending</option>
                  <option value="WAITLIST">Waitlist</option>
                </select>
              </div>

              <button 
                onClick={handleBulkDelete}
                disabled={isDeleting}
                className="w-full py-3.5 bg-red-600 text-white rounded-xl font-bold mt-4 hover:bg-red-700 transition-colors disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Permanently Delete Bookings'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit / Reschedule Modal */}
      {showEditModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-2xl animate-in zoom-in-95">
            <div className="p-6 border-b border-gray-100 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h3 className="font-serif text-xl font-bold text-[#1A1414]">Edit / Reschedule Booking</h3>
                <p className="text-xs text-gray-500 mt-0.5">Update details or move to a new date & time slot.</p>
              </div>
              <button 
                onClick={() => setShowEditModal(false)}
                className="p-2 text-gray-400 hover:text-black hover:bg-gray-100 rounded-full transition-colors"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 mb-1.5">Date *</label>
                  <input 
                    type="date"
                    required
                    min={todayStr}
                    value={editFormData.date}
                    onChange={e => setEditFormData({ ...editFormData, date: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-black"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 mb-1.5">Time Slot *</label>
                  <input 
                    type="text"
                    required
                    placeholder="e.g. 12:00 PM"
                    value={editFormData.time}
                    onChange={e => setEditFormData({ ...editFormData, time: e.target.value })}
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-black"
                  />
                </div>
              </div>

              <div className="p-3 bg-amber-50/60 rounded-xl border border-amber-200 text-[11px] text-amber-800">
                💡 <strong>Conflict Detection:</strong> If you change the date or time, the system will verify the new slot is not already booked by another customer.
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1">First Name</label>
                  <input 
                    type="text"
                    value={editFormData.firstName}
                    onChange={e => setEditFormData({ ...editFormData, firstName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-black"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1">Last Name</label>
                  <input 
                    type="text"
                    value={editFormData.lastName}
                    onChange={e => setEditFormData({ ...editFormData, lastName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-black"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1">Phone</label>
                  <input 
                    type="tel"
                    value={editFormData.phone}
                    onChange={e => setEditFormData({ ...editFormData, phone: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-black"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-600 mb-1">Instagram</label>
                  <input 
                    type="text"
                    value={editFormData.instagram}
                    onChange={e => setEditFormData({ ...editFormData, instagram: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-black"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Email</label>
                <input 
                  type="email"
                  value={editFormData.email}
                  onChange={e => setEditFormData({ ...editFormData, email: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-black"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-600 mb-1">Notes</label>
                <textarea 
                  rows={2}
                  value={editFormData.notes}
                  onChange={e => setEditFormData({ ...editFormData, notes: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm focus:outline-none focus:border-black resize-none"
                />
              </div>

              <div className="flex gap-3 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="flex-1 py-3 text-sm font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="flex-1 py-3 text-sm font-bold text-white bg-[#1A1414] hover:bg-black rounded-xl transition-colors shadow-md flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSavingEdit ? (
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    'Save Changes'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Booking Details Drawer */}
      <div className={`fixed inset-0 bg-black/40 backdrop-blur-sm z-40 transition-opacity duration-300 ${selectedBooking ? 'opacity-100' : 'opacity-0 pointer-events-none'}`} onClick={() => setSelectedBooking(null)} />
      
      <div className={`fixed top-0 right-0 h-full w-full max-w-md bg-white z-50 shadow-2xl transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] ${selectedBooking ? 'translate-x-0' : 'translate-x-full'} overflow-y-auto`}>
        {selectedBooking && (
          <div className="flex flex-col h-full">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50/50 sticky top-0 z-10 backdrop-blur-md">
              <h2 className="text-xl font-serif font-bold text-[#1A1414]">Booking Details</h2>
              <button onClick={() => setSelectedBooking(null)} className="p-2 hover:bg-gray-100 rounded-full transition-colors">
                <svg className="w-5 h-5 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            
            <div className="p-6 flex-1 space-y-8">
              {/* Reference Number */}
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Reference Number</p>
                <div className="bg-gray-50 p-4 rounded-xl border border-gray-100">
                  <p className="font-mono font-bold tracking-wider text-gray-900">{selectedBooking.id}</p>
                </div>
              </div>

              {/* Customer */}
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Customer Information</p>
                <div className="bg-gray-50 p-4 rounded-xl border border-gray-100">
                  <p className="font-bold text-gray-900">{selectedBooking.firstName} {selectedBooking.lastName}</p>
                  <p className="text-sm text-gray-500 mt-1">{selectedBooking.email}</p>
                  <p className="text-sm text-gray-500">{selectedBooking.phone || 'No phone provided'}</p>
                  {selectedBooking.instagram && (
                    <p className="text-sm text-gray-500 mt-2 font-medium">IG: {selectedBooking.instagram}</p>
                  )}
                </div>
              </div>

              {/* Appointment */}
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Appointment</p>
                <div className="bg-gray-50 p-4 rounded-xl border border-gray-100 flex justify-between items-center">
                  <div>
                    <p className="font-bold text-gray-900">{new Date(selectedBooking.date + "T12:00:00").toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</p>
                    <p className="text-sm text-gray-500 mt-1">{selectedBooking.time}</p>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-[10px] font-bold tracking-wide uppercase ${
                      selectedBooking.status?.toUpperCase() === 'CONFIRMED' ? 'bg-green-100 text-green-700' : 
                      selectedBooking.status?.toUpperCase() === 'WAITLIST' ? 'bg-yellow-100 text-yellow-700' : 
                      selectedBooking.status?.toUpperCase() === 'PENDING_VERIFICATION' ? 'bg-amber-100 text-amber-800' :
                      'bg-gray-200 text-gray-700'
                    }`}>
                      {selectedBooking.status?.toUpperCase() === 'PENDING_VERIFICATION' ? 'PENDING (VERIFY)' : (selectedBooking.status || 'PENDING')}
                  </span>
                </div>
              </div>

              {/* Services */}
              <div>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Services</p>
                <div className="bg-gray-50 p-4 rounded-xl border border-gray-100 space-y-3">
                  {selectedBooking.items?.map((item: any, idx: number) => (
                    <div key={idx} className="flex justify-between items-start">
                      <div>
                        <p className="font-bold text-sm text-gray-900">{item.name}</p>
                        <div className="text-xs text-gray-500 mt-1 mb-1 space-y-0.5">
                          {item.selectedLength && <div>• Length: {item.selectedLength.name} (+₦{item.selectedLength.price.toLocaleString()})</div>}
                          {item.selectedDesign && <div>• Design: {item.selectedDesign.name} (+₦{item.selectedDesign.price.toLocaleString()})</div>}
                          {item.selectedExtras?.map((e: any, i: number) => (
                            <div key={i}>• {e.name} (+₦{e.price.toLocaleString()})</div>
                          ))}
                        </div>
                        <p className="text-xs text-gray-500">{item.duration}</p>
                      </div>
                      <p className="font-bold text-sm text-gray-900">{item.price}</p>
                    </div>
                  ))}
                  <div className="border-t border-gray-200 pt-3 flex justify-between items-center">
                    <p className="font-bold text-gray-900">Total Estimated</p>
                    <p className="font-bold text-primary text-lg">{formatBookingTotal(selectedBooking)}</p>
                  </div>
                </div>
              </div>

              {/* Inspiration Photo or Link */}
              {(selectedBooking.photoUrl || selectedBooking.inspirationLink) && (
                <div>
                  <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Nail Inspiration</p>
                  {selectedBooking.photoUrl && (
                    <div className="rounded-xl overflow-hidden border border-gray-200 mb-2">
                      <img src={selectedBooking.photoUrl} alt="Inspiration" className="w-full object-cover" />
                    </div>
                  )}
                  {selectedBooking.inspirationLink && (
                    <a 
                      href={selectedBooking.inspirationLink.startsWith('http') ? selectedBooking.inspirationLink : `https://${selectedBooking.inspirationLink}`} 
                      target="_blank" 
                      rel="noopener noreferrer"
                      className="text-xs font-bold text-blue-600 hover:underline flex items-center gap-1.5 p-3 bg-blue-50/50 rounded-xl border border-blue-100"
                    >
                      <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                      Open Inspiration Link: {selectedBooking.inspirationLink}
                    </a>
                  )}
                </div>
              )}

              {/* Payment Receipt & AI Verification Report */}
              {selectedBooking.receiptUrl && (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-xs font-bold text-gray-400 uppercase tracking-wider">Payment Receipt</p>
                    {selectedBooking.aiVerification ? (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        selectedBooking.aiVerification.status === 'VERIFIED'
                          ? 'bg-green-100 text-green-800'
                          : selectedBooking.aiVerification.status === 'FAILED'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-gray-100 text-gray-600'
                      }`}>
                        {selectedBooking.aiVerification.status === 'VERIFIED' ? '✓ AI Auto-Verified' : selectedBooking.aiVerification.status === 'FAILED' ? '⚠ Manual Review Required' : 'AI Review Skipped'}
                      </span>
                    ) : null}
                  </div>

                  {/* AI Status Card */}
                  {selectedBooking.aiVerification && (
                    <div className="mb-3 p-3.5 rounded-xl border text-xs space-y-1.5 bg-gray-50 border-gray-200">
                      <div className="flex items-center justify-between font-bold text-gray-800">
                        <span>AI Review Assessment:</span>
                        <span className="font-mono">{selectedBooking.aiVerification.status}</span>
                      </div>
                      <p className="text-gray-600 text-[11px] leading-relaxed">
                        {selectedBooking.aiVerification.reason}
                      </p>
                      {selectedBooking.aiVerification.detectedAmount && (
                        <p className="text-gray-700 font-semibold text-[11px]">
                          Detected Deposit: ₦{Number(selectedBooking.aiVerification.detectedAmount).toLocaleString()}
                        </p>
                      )}
                      
                      {/* Receipt Email Dispatch Status */}
                      <div className="pt-2 mt-2 border-t border-gray-200/60 flex items-center justify-between text-[11px]">
                        <span className="text-gray-500 font-medium">Receipt Email Status:</span>
                        {selectedBooking.receiptEmailSent ? (
                          <span className="text-green-700 font-bold flex items-center gap-1">
                            ✓ Sent to client ({selectedBooking.email})
                          </span>
                        ) : selectedBooking.status?.toUpperCase() === 'CONFIRMED' ? (
                          <span className="text-amber-700 font-medium">
                            {selectedBooking.receiptEmailStatus || 'Pending send'}
                          </span>
                        ) : (
                          <span className="text-gray-400 italic">
                            Dispatches when owner approves
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl overflow-hidden border border-gray-200">
                    <img src={selectedBooking.receiptUrl} alt="Payment Receipt" className="w-full object-cover" />
                  </div>
                </div>
              )}

              {/* Notes */}
              {selectedBooking.notes && (
                <div>
                  <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Notes</p>
                  <div className="bg-yellow-50/50 p-4 rounded-xl border border-yellow-100/50">
                    <p className="text-sm text-gray-700 italic">"{selectedBooking.notes}"</p>
                  </div>
                </div>
              )}

              {/* Audit / Edit History */}
              {selectedBooking.editHistory && selectedBooking.editHistory.length > 0 && (
                <div>
                  <p className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Audit History ({selectedBooking.editHistory.length})</p>
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                    {selectedBooking.editHistory.map((item: any, i: number) => (
                      <div key={i} className="text-[11px] p-2.5 bg-gray-50 border border-gray-100 rounded-xl text-gray-600">
                        <div className="flex justify-between items-center font-bold text-gray-800 mb-0.5">
                          <span>{item.action || 'Edited'} by {item.role || 'User'}</span>
                          <span className="text-[10px] text-gray-400 font-normal">
                            {new Date(item.timestamp).toLocaleString()}
                          </span>
                        </div>
                        {item.editedBy && <p className="text-gray-500 text-[10px]">{item.editedBy}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            
            {/* Actions Footer */}
            <div className="p-6 border-t border-gray-100 bg-white space-y-3">
              {isFivePmSlot(selectedBooking.time || '') &&
                selectedBooking.status?.toUpperCase() !== 'CANCELLED' &&
                selectedBooking.status?.toUpperCase() !== 'COMPLETED' &&
                selectedBooking.status?.toUpperCase() !== 'WAITLIST' &&
                !selectedBooking.isBlocked && (
                  <button
                    onClick={() => handlePushTo6Pm(selectedBooking)}
                    disabled={pushingBookingId === selectedBooking.id}
                    className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    {pushingBookingId === selectedBooking.id
                      ? 'Shifting to 6:00 PM...'
                      : 'Push 5:00 PM Booking to 6:00 PM →'}
                  </button>
                )}

              {selectedBooking.status?.toUpperCase() !== 'CANCELLED' && selectedBooking.status?.toUpperCase() !== 'WAITLIST' && (
                <button 
                  onClick={() => handleOpenEditModal(selectedBooking)}
                  className="w-full py-3 bg-gray-50 hover:bg-gray-100 text-gray-900 border border-gray-200 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                  Edit / Reschedule Booking
                </button>
              )}

              {(selectedBooking.status?.toUpperCase() === 'PENDING' || selectedBooking.status?.toUpperCase() === 'PENDING_VERIFICATION') && (
                <button 
                  onClick={() => { updateBookingStatus(selectedBooking.id, 'CONFIRMED'); setSelectedBooking(null); }}
                  className="w-full py-3 bg-green-500 text-white hover:bg-green-600 rounded-xl font-bold transition-colors"
                >
                  Confirm Payment (Approve)
                </button>
              )}

              {selectedBooking.status?.toUpperCase() === 'CONFIRMED' && (
                <div className="flex flex-col md:flex-row gap-3">
                  <button 
                    onClick={() => handleDownloadDocument(selectedBooking)}
                    className="flex-1 py-3 border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl font-bold transition-colors"
                  >
                    Download Invoice
                  </button>
                  <button 
                    onClick={() => { updateBookingStatus(selectedBooking.id, 'COMPLETED'); setSelectedBooking(null); }}
                    className="flex-1 py-3 bg-[#1A1414] text-white hover:bg-black rounded-xl font-bold transition-colors"
                  >
                    Generate Receipt
                  </button>
                </div>
              )}

              {selectedBooking.status?.toUpperCase() === 'COMPLETED' && (
                <div className="flex flex-col md:flex-row gap-3">
                  <button 
                    onClick={() => handleDownloadDocument(selectedBooking)}
                    className="flex-1 py-3 border border-gray-200 text-gray-700 hover:bg-gray-50 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                    Download Receipt
                  </button>
                  <button 
                    onClick={() => sendReceipt(selectedBooking.id)}
                    disabled={sendingReceipt}
                    className="flex-1 py-3 bg-[#1A1414] text-white hover:bg-black rounded-xl font-bold transition-colors disabled:opacity-50"
                  >
                    {sendingReceipt ? 'Emailing...' : 'Email Receipt'}
                  </button>
                </div>
              )}

              {selectedBooking.status?.toUpperCase() !== 'CANCELLED' && selectedBooking.status?.toUpperCase() !== 'COMPLETED' && (
                <button 
                  onClick={() => { updateBookingStatus(selectedBooking.id, 'CANCELLED'); setSelectedBooking(null); }}
                  className="w-full py-3 bg-gray-100 text-gray-700 hover:bg-red-50 hover:text-red-600 rounded-xl font-bold transition-colors"
                >
                  Cancel Booking
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
