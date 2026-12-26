import type { Vehicle, BookingData, ApiResponse, DashboardData } from '../types';

const API_BASE = import.meta.env.VITE_API_BASE || '/api';

export interface ScanLicenseResult extends Partial<BookingData> {
  ocrError?: string;
  licensePhotoBucket?: string;
  licensePhotoPath?: string;
}


export interface OwnerInquiry {
  ownerName: string; phone: string; email: string; make: string; model: string;
  year: number; registration: string; location: string;
  dailyRate: number | null; notes: string; vehicleRules: string; photoCount: number;
  photoUrls: string[]; photoPaths: string[];
}

const AVAILABILITY_TIMEOUT_MS = 15000;
const CHAT_TIMEOUT_MS = 60000;

// Fetch with a hard timeout so an availability check can never leave the
// UI stuck on "Checking availability...". An optional caller signal lets
// a newer selection cancel a stale in-flight request.
async function withTimeout<T>(init: RequestInit, timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const callerSignal = init.signal;
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timeoutId);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

async function fetchWithTimeout(input: string, init: RequestInit = {}, timeoutMs = AVAILABILITY_TIMEOUT_MS): Promise<Response> {
  return withTimeout(init, timeoutMs, (signal) => fetch(input, { ...init, signal }));
}

// Timeout covers reading/parsing the body too: a response whose headers
// arrive but whose body stalls must not leave the UI on "Checking...".
async function fetchJsonWithTimeout(input: string, init: RequestInit = {}, timeoutMs = AVAILABILITY_TIMEOUT_MS): Promise<{ response: Response; data: any }> {
  return withTimeout(init, timeoutMs, async (signal) => {
    const response = await fetch(input, { ...init, signal });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  });
}
const ADMIN_KEY = import.meta.env.VITE_ADMIN_KEY || '';

// Public fleet gate (hero suggestion, homepage fleet, /book list all read
// getVehicles): only verified + shown vehicles, never marked test vehicles
// (TEST naming convention, e.g. 'TEST PhotoUploadTest'). The backend
// /api/vehicles filter is authoritative; this is defence in depth so a
// stale or unfiltered response still cannot surface a test vehicle.
const isPublicVehicle = (v: Vehicle): boolean =>
  !/\btest\b/i.test(v.name || '') &&
  v.isTest !== true &&
  v.verified !== false &&
  v.showOnSite !== false;

export const api = {
  // Get available vehicles
  async getVehicles(): Promise<Vehicle[]> {
    try {
      const { response, data } = await fetchJsonWithTimeout(`${API_BASE}/vehicles`);
      if (!response.ok) throw new Error('Failed to fetch vehicles');
      return (data.vehicles || []).filter(isPublicVehicle).map((v: Vehicle) => ({
        ...v,
        features: Array.isArray(v.features)
          ? v.features
          : String(v.features || '').split(/[,;|\n]/).map((s) => s.trim()).filter(Boolean),
      }));
    } catch (error) {
      console.error('API Error:', error);
      // Return fallback vehicle from poster
      return [
        {
          id: 'v1',
          name: 'Suzuki Swift',
          rate: 120,
          seats: 5,
          transmission: 'automatic',
          fuelType: 'petrol',
          description: 'Clean, reliable Suzuki Swift for getting around Barbados. Airport pickup, automatic, air conditioning.',
          imageUrl: '/vehicle.webp',
          features: ['Air Conditioning', 'Airport Pickup', 'Automatic', '5 Seats'],
        },
      ];
    }
  },

  // Submit booking
  async createBooking(booking: BookingData): Promise<ApiResponse<{ bookingId: string; status?: string; responseDeadline?: string; responseWindowHours?: number }>> {
    const response = await fetch(`${API_BASE}/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking),
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Booking failed' }));
      throw new Error(error.detail || error.message || 'Booking failed');
    }

    const data = await response.json();
    return {
      success: true,
      data,
      bookingRef: data.bookingId || 'BK-' + Date.now(),
    };
  },


  async requestOwnerMagicLink(email: string): Promise<{ success: boolean; message: string }> {
    const r = await fetch(`${API_BASE}/owner/auth/request-link`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    if (!r.ok) throw new Error('Could not send sign-in link');
    return r.json();
  },
  async exchangeOwnerMagicLink(token: string): Promise<{ success: boolean; email: string }> {
    const r = await fetch(`${API_BASE}/owner/auth/exchange`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.detail || 'Sign-in link invalid or expired. Request a new one.'); }
    return r.json();
  },
  async ownerLogout(): Promise<void> {
    await fetch(`${API_BASE}/owner/auth/logout`, { method: 'POST', credentials: 'include' });
  },
  async getOwnerMe(): Promise<any> {
    const r = await fetch(`${API_BASE}/owner/me`, { credentials: 'include' });
    if (!r.ok) throw new Error('Not signed in');
    return r.json();
  },
  async setOwnerCarAvailability(inquiryId: string, available: boolean): Promise<any> {
    const r = await fetch(`${API_BASE}/owner/cars/${inquiryId}/availability`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ available }) });
    if (!r.ok) throw new Error('Could not update availability');
    return r.json();
  },
  async setOwnerCarRate(inquiryId: string, dailyRate: number): Promise<any> {
    const r = await fetch(`${API_BASE}/owner/cars/${inquiryId}/rate`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dailyRate }) });
    if (!r.ok) throw new Error('Could not save rate');
    return r.json();
  },
  async getOwnerLead(leadId: string, token: string): Promise<any> {
    const r = await fetch(`${API_BASE}/owner/leads/${leadId}?token=${encodeURIComponent(token)}`, { credentials: 'include' });
    if (!r.ok) throw new Error('This request link is invalid or expired.');
    return r.json();
  },
  async respondOwnerLead(leadId: string, action: 'accept' | 'decline', token = ''): Promise<any> {
    const r = await fetch(`${API_BASE}/owner/leads/${leadId}/respond`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, token }) });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.detail || 'Could not save your response'); }
    return r.json();
  },

  async submitOwnerInquiry(inquiry: OwnerInquiry): Promise<{ success: boolean; inquiryId: string }> {
    const response = await fetch(`${API_BASE}/owner-inquiries`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(inquiry),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Submission failed' }));
      const detail = Array.isArray(error.detail) ? error.detail[0]?.msg : error.detail;
      throw new Error(detail || 'Submission failed. Please try again.');
    }
    return await response.json();
  },

  // Check availability
  async checkAvailability(pickupDate: string, returnDate: string, vehicleId: string = 'v1', signal?: AbortSignal): Promise<{ available: boolean; conflicts: { type: string }[] }> {
    const { response, data } = await fetchJsonWithTimeout(`${API_BASE}/check-availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pickupDate, returnDate, vehicleId }),
      signal,
    });
    if (!response.ok) {
      throw new Error(data.detail || 'Availability check failed');
    }
    return data;
  },

  // Booked dates for a calendar month. Goes through API_BASE (not a
  // root-relative /api path) so the GitHub Pages preview reaches the
  // live API instead of github.io.
  async checkAvailabilityBatch(startDate: string, endDate: string, signal?: AbortSignal, vehicleId?: string): Promise<{ bookedDates: string[] }> {
    const response = await fetchWithTimeout(`${API_BASE}/check-availability-batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startDate, endDate, vehicleId: vehicleId || '' }),
      signal,
    });
    if (!response.ok) throw new Error('Availability check failed');
    const data = await response.json();
    return { bookedDates: Array.isArray(data.bookedDates) ? data.bookedDates : [] };
  },

  // Scan and verify licence. The endpoint saves the photo to the licence
  // bucket before OCR; ocrError is present when storage succeeded but
  // OCR did not, and licensePhotoUrl is returned either way on success.
  async scanLicense(imageData: string): Promise<ScanLicenseResult> {
    const response = await fetch(`${API_BASE}/scan-license`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: imageData }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'License scan failed' }));
      throw new Error(error.detail || 'Licence scan failed');
    }
    return await response.json();
  },

  // Upload license photo to GCS
  async uploadPhoto(imageData: string, bookingRef?: string): Promise<string> {
    const response = await fetch(`${API_BASE}/upload-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: imageData, bookingRef: bookingRef || '' }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Photo upload failed' }));
      throw new Error(error.detail || 'Photo upload failed');
    }
    const data = await response.json();
    return data.url || '';
  },

  // Upload an owner vehicle photo to GCS; returns signed URL + permanent path
  async uploadVehiclePhoto(imageData: string): Promise<{ url: string; path: string }> {
    const response = await fetch(`${API_BASE}/upload-vehicle-photo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: imageData }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Photo upload failed' }));
      throw new Error(error.detail || 'Photo upload failed');
    }
    const data = await response.json();
    return { url: data.url || '', path: data.path || '' };
  },

  // Chat with the booking agent
  async chat(message: string, sessionId: string = ''): Promise<{ response: string; bookingRef: string; sessionId?: string }> {
    try {
      const { response, data } = await fetchJsonWithTimeout(`${API_BASE}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, session_id: sessionId }),
      }, CHAT_TIMEOUT_MS);
      if (!response.ok || !data.response) throw new Error('Chat failed');
      return {
        response: data.response,
        bookingRef: data.booking_ref || data.bookingRef || '',
        sessionId: data.session_id || '',
      };
    } catch (error) {
      console.error('Chat error:', error);
      return { response: 'Sorry, I could not confirm that just now. Please try again in a moment, or continue to booking and we will confirm your dates there.', bookingRef: '', sessionId: '' };
    }
  },

  // Profile management
  async getProfile(email: string): Promise<{ profile: Record<string, string> | null }> {
    try {
      const response = await fetch(`${API_BASE}/profiles/${encodeURIComponent(email)}`);
      if (response.status === 404) return { profile: null };
      if (!response.ok) throw new Error('Failed to fetch profile');
      const data = await response.json();
      const raw = data.profile || {};
      // Sheet returns lowercase headers — normalize to camelCase
      const profile: Record<string, string> = {
        email: raw.email || '',
        name: raw.name || '',
        phone: raw.phone || '',
        address: raw.address || '',
        licenseNumber: raw.licensenumber || raw.licenseNumber || '',
        licenseExpiry: raw.licenseexpiry || raw.licenseExpiry || '',
        licenseIssuer: raw.licenseissuer || raw.licenseIssuer || '',
        licenseClass: raw.licenseclass || raw.licenseClass || '',
        licensePhotoUrl: raw.licensephotourl || raw.licensePhotoUrl || '',
      };
      return { profile };
    } catch {
      return { profile: null };
    }
  },

  async getMyBookings(email: string): Promise<any[]> {
    try {
      const response = await fetch(`${API_BASE}/bookings/mine?email=${encodeURIComponent(email)}`);
      if (!response.ok) throw new Error('Failed to fetch bookings');
      const data = await response.json();
      return data.bookings || [];
    } catch (error) {
      console.error('Error fetching my bookings:', error);
      return [];
    }
  },

  async saveProfile(profile: {
    email: string;
    name?: string;
    phone?: string;
    address?: string;
    licenseNumber?: string;
    licenseExpiry?: string;
    licenseIssuer?: string;
    licenseClass?: string;
    licensePhotoUrl?: string;
    googleId?: string;
  }): Promise<{ success: boolean }> {
    const response = await fetch(`${API_BASE}/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    });
    if (!response.ok) throw new Error('Failed to save profile');
    return await response.json();
  },

  // Admin dashboard
  async getAdminDashboard(): Promise<DashboardData> {
    const response = await fetch(`${API_BASE}/admin/dashboard?key=${encodeURIComponent(ADMIN_KEY)}`);
    if (!response.ok) throw new Error('Failed to load dashboard data');
    return await response.json();
  },
};
