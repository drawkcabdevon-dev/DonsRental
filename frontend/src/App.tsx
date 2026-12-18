import type { BookingData, Vehicle, BookingStep, PricingPackage } from './types';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { api } from './services/api';
import {
  Button,
  Input,
  Spinner,
  Alert,
  ChatWidget,
} from './components/index';
import { DrivingStepper } from './components/DrivingStepper';
import { DrivingLoader } from './components/DrivingLoader';
import { VehicleCard, PricingBreakdown, PricingPackages, PRICING_PACKAGES } from './components/VehicleCard';
import { PersonalInfoForm, LicenseVerificationForm } from './components/Forms';
import { BookingSummary, BookingConfirmation } from './components/Summary';
import { AvailabilityCalendar } from './components/AvailabilityCalendar';
import TermsAndConditions from './pages/TermsAndConditions';
import PrivacyPolicy from './pages/PrivacyPolicy';
import { AdminDashboard } from './pages/AdminDashboard';
import { LandingPage } from './pages/LandingPage';
import { ListYourCar } from './pages/ListYourCar';
import { OwnerDashboard, OwnerAuth, OwnerLeadAction } from './pages/OwnerDashboard';
import { useStepTransition } from './hooks/useAnimations';
import { useRouteHead } from './hooks/useRouteHead';
import { Check, X, AlertTriangle, MessageSquare, Calendar, Zap, ArrowLeft, ArrowRight, CircleCheck } from 'lucide-react';
import { BOOKING_TERMS, ageOn, formatBarbadosDate, parseISODate, parseTypedDate, typedDateValue, validLicenceNumber, validPhone } from './lib/booking';

interface Toast {
  id: number;
  type: 'success' | 'error' | 'warning' | 'info';
  message: string;
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: any) => void;
          renderButton: (element: HTMLElement, config: any) => void;
          disableAutoSelect: () => void;
        };
      };
    };
  }
}

let _toastId = 0;

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  useRouteHead();
  // LandingPage also serves the catch-all route, so unknown paths are
  // landing too — otherwise they'd stack the site header (bolt) above
  // the landing nav (bolt).
  const isLandingPage = !['/admin', '/terms', '/privacy', '/list-your-car', '/owner', '/owner/auth', '/book'].includes(location.pathname)
    && !location.pathname.startsWith('/owner/leads/');
  const widgetEntryInit = (() => { const q = new URLSearchParams(location.search); return q.get('from') === 'widget' && Boolean(q.get('vehicle')) && Boolean(parseISODate(q.get('pickup') || undefined)) && Boolean(parseISODate(q.get('return') || undefined)); })();
  const [widgetEntry, setWidgetEntry] = useState(widgetEntryInit);
  const [step, setStep] = useState<BookingStep>(widgetEntryInit ? 2 : 1);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [bookingRef, setBookingRef] = useState('');
  const [pendingOwner, setPendingOwner] = useState(false);
  const [responseWindowHours, setResponseWindowHours] = useState(24);
  const [capturedImageData, setCapturedImageData] = useState<string | null>(null);
  const [capturedPhotoPreview, setCapturedPhotoPreview] = useState<string | null>(null);
  const [scanningLicense, setScanningLicense] = useState(false);
  const [licenseScan, setLicenseScan] = useState<{
    status: 'idle' | 'scanning' | 'success' | 'partial' | 'failed';
    message: string;
    extractedCount: number;
  }>({ status: 'idle', message: '', extractedCount: 0 });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const [dateAvailability, setDateAvailability] = useState<{ available: boolean; loading: boolean; message: string }>({ available: true, loading: false, message: '' });
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [user, setUser] = useState<{ email: string; name: string; googleId: string } | null>(null);
  const [profileSaved, setProfileSaved] = useState(false);

  // Step transition refs for GSAP animations
  const step1Ref = useStepTransition(`step-1-${step}`);
  const step2Ref = useStepTransition(`step-2-${step}`);
  const step3Ref = useStepTransition(`step-3-${step}`);
  const step4Ref = useStepTransition(`step-4-${step}`);
  const step5Ref = useStepTransition(`step-5-${step}`);
  const confirmRef = useStepTransition(`confirm-${bookingRef}`);

  const addToast = useCallback((type: Toast['type'], message: string) => {
    const id = ++_toastId;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 5000);
  }, []);

  const [booking, setBooking] = useState<BookingData>(() => {
    const q = new URLSearchParams(location.search);
    const pickup = q.get('pickup') || undefined;
    const ret = q.get('return') || undefined;
    const vehicle = q.get('vehicle') || undefined;
    return {
      step: 1,
      vehicleId: vehicle,
      pickupDate: parseISODate(pickup) ? pickup : undefined,
      returnDate: parseISODate(ret) ? ret : undefined,
      pickupTime: '09:00',
      returnTime: '09:00',
      pickupLocation: '',
      dropoffLocation: '',
      totalDays: 0,
      totalCost: 0,
    };
  });
  const [typedPickup, setTypedPickup] = useState(() => typedDateValue(booking.pickupDate));
  const [typedReturn, setTypedReturn] = useState(() => typedDateValue(booking.returnDate));

  // Hero date search navigates to /book?pickup=..&return=.. while App is
  // already mounted, so sync valid query dates into the booking state.
  useEffect(() => {
    if (location.pathname !== '/book') return;
    const q = new URLSearchParams(location.search);
    const pickup = q.get('pickup') || undefined;
    const ret = q.get('return') || undefined;
    const vehicle = q.get('vehicle') || undefined;
    if (!parseISODate(pickup) && !parseISODate(ret) && !vehicle) return;
    setBooking((prev) => ({
      ...prev,
      pickupDate: parseISODate(pickup) ? pickup : prev.pickupDate,
      returnDate: parseISODate(ret) ? ret : prev.returnDate,
      vehicleId: vehicle || prev.vehicleId,
      selectedPackage: (parseISODate(pickup) || parseISODate(ret)) ? undefined : prev.selectedPackage,
    }));
    if (q.get('from') === 'widget' && vehicle && parseISODate(pickup) && parseISODate(ret)) { setWidgetEntry(true); setStep((prev) => (prev === 1 ? 2 : prev)); }
    if (parseISODate(pickup)) setTypedPickup(typedDateValue(pickup));
    if (parseISODate(ret)) setTypedReturn(typedDateValue(ret));
  }, [location.pathname, location.search]);

  const handlePackageSelect = (pkg: PricingPackage) => {
    // Selecting a package only records the duration; it never invents
    // dates. Tap again to clear. Package price applies only when the
    // chosen dates match the package duration (see calculateTotalCost).
    setBooking((prev) => {
      const clearing = prev.selectedPackage === pkg.id;
      let returnDate = prev.returnDate;
      if (!clearing && prev.pickupDate) {
        const d = new Date(`${prev.pickupDate}T12:00:00`);
        d.setDate(d.getDate() + pkg.days);
        returnDate = d.toISOString().slice(0, 10);
        setTypedReturn(typedDateValue(returnDate));
      }
      return {
        ...prev,
        selectedPackage: clearing ? undefined : pkg.id,
        vehicleId: prev.vehicleId || 'v1',
        returnDate,
        returnTime: prev.pickupTime || '09:00',
      };
    });
    setError('');
  };

  const handleLicenseScan = async (imageData: string) => {
    setCapturedImageData(imageData);
    setCapturedPhotoPreview(imageData);
    setScanningLicense(true);
    setLicenseScan({ status: 'scanning', message: 'Saving your licence photo and reading the details...', extractedCount: 0 });

    try {
      const extracted = await api.scanLicense(imageData);
      const photoSaved = Boolean(extracted.licensePhotoUrl);
      if (photoSaved) {
        // The scan endpoint has already saved this exact photo to the
        // licence bucket, so confirmation must not upload it again.
        setCapturedImageData(null);
      }

      // Count what OCR actually returned so the messaging can match
      // reality: full, partial, or nothing read.
      const extractedValues = [
        extracted.customerName,
        extracted.customerAddress,
        extracted.licenseNumber,
        extracted.licenseExpiry,
        extracted.licenseIssuer,
        extracted.licenseClass,
      ];
      const extractedCount = extractedValues.filter((v) => typeof v === 'string' && v.trim()).length;

      setBooking((prev) => ({
        ...prev,
        customerName: extracted.customerName || prev.customerName,
        customerAddress: extracted.customerAddress || prev.customerAddress,
        licenseNumber: extracted.licenseNumber || prev.licenseNumber,
        licenseExpiry: extracted.licenseExpiry || prev.licenseExpiry,
        licenseIssuer: extracted.licenseIssuer || prev.licenseIssuer,
        licenseClass: extracted.licenseClass || prev.licenseClass,
        dateOfBirth: extracted.dateOfBirth || prev.dateOfBirth,
        licensePhotoUrl: extracted.licensePhotoUrl || prev.licensePhotoUrl,
      }));

      if (extractedCount === extractedValues.length && !extracted.ocrError) {
        setLicenseScan({
          status: 'success',
          message: photoSaved
            ? 'Licence photo saved and details read from it. Please check them below.'
            : 'Details read from your licence. Please check them below.',
          extractedCount,
        });
        addToast('success', 'Licence scanned — please check the details');
      } else if (extractedCount > 0) {
        setLicenseScan({
          status: 'partial',
          message: photoSaved
            ? 'Licence photo saved. We could only read some details — please check them and fill in anything missing.'
            : 'We could only read some details — please check them and fill in anything missing.',
          extractedCount,
        });
        addToast('warning', 'Only some licence details could be read — please check and complete them');
      } else {
        setLicenseScan({
          status: 'failed',
          message: photoSaved
            ? 'Licence photo saved, but we could not read the details from it. Please enter them manually below.'
            : 'We could not read the details from that photo. Please enter them manually below.',
          extractedCount,
        });
        addToast('warning', 'Could not read licence details — please enter them manually');
      }
    } catch {
      // Scan request failed outright (including photo storage): the
      // captured photo is kept and uploaded at confirmation instead.
      setLicenseScan({
        status: 'failed',
        message: 'The licence scan did not go through, so no details were read. Please enter them manually below; your photo will be uploaded when you confirm.',
        extractedCount: 0,
      });
      addToast('error', 'Licence scan failed — please enter details manually');
    } finally {
      setScanningLicense(false);
    }
  };

  // Google Sign-In initialization
  useEffect(() => {
    const initGoogleSignIn = () => {
      if (typeof window.google === 'undefined') return;

      window.google.accounts.id.initialize({
        client_id: '450188951493-kb2oaaugj0esli53sa5hroag335ahkt6.apps.googleusercontent.com',
        callback: handleGoogleSignIn,
        auto_select: false,
        cancel_on_tap_outside: true,
      });
    };

    // Wait for GIS script to load
    const timer = setTimeout(initGoogleSignIn, 500);
    return () => clearTimeout(timer);
  }, []);

  // Load user profile on mount if logged in
  useEffect(() => {
    const savedUser = localStorage.getItem('donsrental_user');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        setUser(parsed);
        // Pre-fill booking form with profile data
        loadProfileIntoBooking(parsed.email);
      } catch { /* ignore */ }
    }
  }, []);

  const handleGoogleSignIn = async (response: any) => {
    try {
      // Decode the JWT token to get user info
      const payload = JSON.parse(atob(response.credential.split('.')[1]));
      const userData = {
        email: payload.email,
        name: payload.name || '',
        googleId: payload.sub,
      };
      setUser(userData);
      localStorage.setItem('donsrental_user', JSON.stringify(userData));

      // Load existing profile to pre-fill booking
      await loadProfileIntoBooking(userData.email);
      addToast('success', `Welcome back, ${userData.name || userData.email}!`);
    } catch (err) {
      console.error('Google sign-in error:', err);
      addToast('error', 'Sign-in failed — please try again');
    }
  };

  const loadProfileIntoBooking = async (email: string) => {
    try {
      const { profile } = await api.getProfile(email);
      if (profile) {
        setBooking((prev) => ({
          ...prev,
          customerName: profile.name || prev.customerName,
          customerEmail: profile.email || prev.customerEmail,
          customerPhone: profile.phone || prev.customerPhone,
          customerAddress: profile.address || prev.customerAddress,
          licenseNumber: profile.licenseNumber || prev.licenseNumber,
          licenseExpiry: profile.licenseExpiry || prev.licenseExpiry,
          licenseIssuer: profile.licenseIssuer || prev.licenseIssuer,
          licenseClass: profile.licenseClass || prev.licenseClass,
          licensePhotoUrl: profile.licensePhotoUrl || prev.licensePhotoUrl,
        }));
      }
    } catch { /* profile not found — that's fine */ }
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    try {
      await api.saveProfile({
        email: user.email,
        name: booking.customerName || user.name,
        phone: booking.customerPhone,
        address: booking.customerAddress,
        licenseNumber: booking.licenseNumber,
        licenseExpiry: booking.licenseExpiry,
        licenseIssuer: booking.licenseIssuer,
        licenseClass: booking.licenseClass,
        licensePhotoUrl: booking.licensePhotoUrl || '',
        googleId: user.googleId,
      });
      setProfileSaved(true);
      addToast('success', 'Profile saved! Next time your info will auto-fill.');
    } catch {
      addToast('error', 'Failed to save profile — please try again');
    }
  };

  const handleSignOut = () => {
    setUser(null);
    setProfileSaved(false);
    localStorage.removeItem('donsrental_user');
    if (typeof window.google !== 'undefined') {
      window.google.accounts.id.disableAutoSelect();
    }
  };

  const handleRenderGoogleButton = (containerId: string) => {
    if (typeof window.google === 'undefined') return;
    const container = document.getElementById(containerId);
    if (container && container.childElementCount === 0) {
      window.google.accounts.id.renderButton(container, {
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
        shape: 'rectangular',
        width: 300,
      });
    }
  };

  // Render Google Sign-In button when confirmation page loads
  useEffect(() => {
    if (bookingRef && !user) {
      const timer = setTimeout(() => handleRenderGoogleButton('google-signin-button'), 300);
      return () => clearTimeout(timer);
    }
  }, [bookingRef, user]);

  useEffect(() => {
    const loadVehicles = async () => {
      setLoading(true);
      try {
        const data = await api.getVehicles();
        setVehicles(data);
      } catch (err) {
        setError('Failed to load vehicles');
      } finally {
        setLoading(false);
      }
    };
    loadVehicles();
  }, []);

  // No pre-selected dates: the customer chooses pickup/return explicitly.

  useEffect(() => {
    if (stepHeadingRef.current) {
      stepHeadingRef.current.focus();
    }
  }, [step, bookingRef]);

  // Live availability check when dates change
  useEffect(() => {
    if (!booking.pickupDate || !booking.returnDate) {
      setDateAvailability({ available: true, loading: false, message: '' });
      return;
    }

    const pickup = new Date(`${booking.pickupDate}T${booking.pickupTime || '09:00'}:00`);
    const returnDate = new Date(`${booking.returnDate}T${booking.returnTime || '17:00'}:00`);
    if (Number.isNaN(pickup.getTime()) || Number.isNaN(returnDate.getTime()) || returnDate <= pickup) {
      setDateAvailability({ available: false, loading: false, message: 'Return must be after pickup — choose a later return time or date' });
      return;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (pickup < today) {
      setDateAvailability({ available: false, loading: false, message: 'Pickup date cannot be in the past' });
      return;
    }

    const controller = new AbortController();
    setDateAvailability((prev) => ({ ...prev, loading: true, message: '' }));
    const timeoutId = setTimeout(async () => {
      try {
        const result = await api.checkAvailability(booking.pickupDate!, booking.returnDate!, booking.vehicleId || 'v1', controller.signal);
        if (!controller.signal.aborted) {
          if (result.available) {
            setDateAvailability({ available: true, loading: false, message: 'Dates are available' });
          } else {
            const msg = 'Those dates are booked — please choose different dates.';
            setDateAvailability({ available: false, loading: false, message: msg });
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          setDateAvailability({ available: true, loading: false, message: 'Could not check availability — proceed with caution' });
        }
      }
    }, 500); // debounce 500ms

    return () => {
      controller.abort();
      clearTimeout(timeoutId);
    };
  }, [booking.pickupDate, booking.pickupTime, booking.returnDate, booking.returnTime, booking.vehicleId]);

  // Rental days are counted in 24-hour periods from pickup date+time to
  // return date+time: same day (return after pickup) = 1 day, exactly
  // 24 hours = 1 day, 25 hours = 2 days. Returns 0 for an invalid range
  // (return at or before pickup), which validation blocks.
  const calculateTotalDays = () => {
    if (!booking.pickupDate || !booking.returnDate) return 1;
    const pickup = new Date(`${booking.pickupDate}T${booking.pickupTime || '09:00'}:00`);
    const returnDate = new Date(`${booking.returnDate}T${booking.returnTime || '17:00'}:00`);
    const elapsedMs = returnDate.getTime() - pickup.getTime();
    if (Number.isNaN(elapsedMs) || elapsedMs <= 0) return 0;
    return Math.max(1, Math.ceil(elapsedMs / (1000 * 60 * 60 * 24)));
  };

  const appliedPackage = () => {
    // Packages are priced for the Suzuki Swift (v1) only; owner-listed
    // vehicles always price at their own daily rate.
    if (booking.vehicleId && booking.vehicleId !== 'v1') return undefined;
    const days = calculateTotalDays();
    return PRICING_PACKAGES.find((pkg) => pkg.days === days && (pkg.id === booking.selectedPackage || !booking.selectedPackage));
  };

  const calculateTotalCost = () => {
    const selectedVehicle = vehicles.find((v) => v.id === booking.vehicleId);
    if (!selectedVehicle) return 0;
    const pkg = appliedPackage();
    return pkg ? pkg.totalCost : calculateTotalDays() * selectedVehicle.rate;
  };

  const validateEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  const handleNextStep = async () => {
    setError('');

    if (step === 1 && !booking.vehicleId) {
      setError('Please select a vehicle to continue');
      addToast('error', 'Please select a vehicle to continue');
      return;
    }
    if (step === 2) {
      if (!booking.pickupDate || !booking.returnDate) {
        setError('Please select both pickup and return dates');
        return;
      }
      if (!booking.pickupTime || !booking.returnTime) {
        setError('Please select pickup and return times');
        return;
      }
      const pickup = new Date(`${booking.pickupDate}T${booking.pickupTime}:00`);
      const returnDate = new Date(`${booking.returnDate}T${booking.returnTime}:00`);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (pickup < today) {
        setError('Pickup date cannot be in the past');
        return;
      }
      if (Number.isNaN(pickup.getTime()) || Number.isNaN(returnDate.getTime()) || returnDate <= pickup) {
        setError('Return must be after pickup — choose a later return time or date');
        return;
      }
      if (!dateAvailability.available) {
        setError('Selected dates are not available — please choose different dates');
        return;
      }
      if (!booking.pickupLocation || !booking.pickupLocation.trim()) {
        setError('Please tell us where you will pick up the car');
        return;
      }
    }
    if (step === 5 && !termsAccepted) {
      setError('Please accept the Terms & Conditions to continue');
      return;
    }
    if (step === 3) {
      // Manual entry may continue without a photo; the photo is enforced
      // before confirmation (step 5 gate), so a missing photo here is not
      // a dead end.
      if (!validLicenceNumber(booking.licenseNumber)) {
        setError('Please enter a valid licence number');
        return;
      }
      if (!booking.licenseExpiry || !booking.licenseExpiry.trim()) {
        setError('Please confirm your licence expiry date');
        return;
      }
      const expiry = new Date(booking.licenseExpiry);
      const returnDay = booking.returnDate ? new Date(booking.returnDate) : new Date();
      if (Number.isNaN(expiry.getTime()) || expiry < returnDay) {
        setError('Your licence must be valid through your return date');
        return;
      }
      const age = ageOn(booking.dateOfBirth, parseISODate(booking.pickupDate) || new Date());
      if (age === null) {
        setError('Please enter your date of birth — drivers must be 21 or over');
        return;
      }
      if (age < BOOKING_TERMS.minimumDriverAge) {
        setError(`Drivers must be at least ${BOOKING_TERMS.minimumDriverAge} years old`);
        return;
      }
      const issued = parseISODate(booking.licenseIssueDate);
      if (!issued) {
        setError('Please enter the date your licence was issued');
        return;
      }
      const heldYears = ((parseISODate(booking.pickupDate) || new Date()).getTime() - issued.getTime()) / (365.25 * 86400000);
      if (heldYears < BOOKING_TERMS.minimumLicenceYears) {
        setError('You must have held your licence for at least one year');
        return;
      }
      if (Boolean(booking.additionalDriverName?.trim()) !== Boolean(booking.additionalDriverLicenseNumber?.trim())) {
        setError('Please complete both additional-driver fields or leave both blank');
        return;
      }
      if (booking.additionalDriverLicenseNumber && !validLicenceNumber(booking.additionalDriverLicenseNumber)) {
        setError('Please enter a valid additional-driver licence number');
        return;
      }
    }
    if (step === 4) {
      if (!booking.customerName || !booking.customerName.trim()) {
        setError('Please enter your full name');
        return;
      }
      if (!booking.customerEmail || !validateEmail(booking.customerEmail)) {
        setError('Please enter a valid email address');
        return;
      }
      if (!validPhone(booking.customerPhone)) {
        setError('Please enter a valid phone number');
        return;
      }
    }

    if (step < 5) {
      setStep((step + 1) as BookingStep);
      return;
    }

    // Step 5 → submit booking
    setLoading(true);
    try {
      // Final licence gate before any booking is created. Step 3 checks the
      // same fields; this also covers a customer who navigated back and
      // cleared them before confirming.
      const licenseNumber = (booking.licenseNumber || '').trim();
      const licenseExpiry = (booking.licenseExpiry || '').trim();
      const expiryDate = licenseExpiry ? new Date(licenseExpiry) : null;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (!licenseNumber || !expiryDate || Number.isNaN(expiryDate.getTime())) {
        setError('A valid driver\'s licence is required to confirm your booking');
        return;
      }
      expiryDate.setHours(23, 59, 59, 999);
      if (expiryDate < today) {
        setError('Your licence appears to be expired');
        return;
      }

      // Check availability before submitting
      const availability = await api.checkAvailability(
        booking.pickupDate!,
        booking.returnDate!,
        booking.vehicleId || 'v1'
      );
      if (!availability.available) {
        setError('Those dates are booked — please choose different dates.');
        return;
      }

      // Upload BEFORE creating the booking. A failed upload blocks
      // confirmation — no "email the photo later" bypass. A licence photo
      // already saved on the profile needs no re-upload.
      let licensePhotoUrl = (booking.licensePhotoUrl || '').trim();
      const unsavedPhotoData = capturedImageData
        || (licensePhotoUrl.startsWith('data:') ? licensePhotoUrl : null);
      if (unsavedPhotoData) {
        try {
          licensePhotoUrl = await api.uploadPhoto(unsavedPhotoData);
          setBooking((prev) => ({ ...prev, licensePhotoUrl }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Photo upload failed';
          setError(`Your licence photo could not be uploaded (${msg}). Your booking was not confirmed — please try again.`);
          return;
        }
      }
      if (!licensePhotoUrl) {
        setError('A photo of your driver\'s licence is required to confirm your booking');
        return;
      }

      const bookingData = {
        ...booking,
        vehicleName: selectedVehicle?.name || booking.vehicleName || '',
        dropoffLocation: (booking.dropoffLocation || '').trim() || booking.pickupLocation || '',
        licenseNumber,
        licenseExpiry,
        licensePhotoUrl,
        totalDays: calculateTotalDays(),
        totalCost: calculateTotalCost(),
        selectedPackage: appliedPackage()?.id || booking.selectedPackage || '',
      };

      const response = await api.createBooking(bookingData);
      if (response.success && response.bookingRef) {
        setBookingRef(response.bookingRef);
        const pending = response.data?.status === 'PendingOwner';
        setPendingOwner(pending);
        setResponseWindowHours(response.data?.responseWindowHours || 24);
        addToast('success', pending
          ? `Request sent! Confirmation within ${response.data?.responseWindowHours || 24} hours. Reference: ${response.bookingRef}`
          : `Booking confirmed! Reference: ${response.bookingRef}`);

        // Auto-save profile for logged-in users
        if (user) {
          try {
            await api.saveProfile({
              email: user.email,
              name: booking.customerName || user.name,
              phone: booking.customerPhone,
              address: booking.customerAddress,
              licenseNumber,
              licenseExpiry,
              licenseIssuer: booking.licenseIssuer,
              licenseClass: booking.licenseClass,
              licensePhotoUrl,
              googleId: user.googleId,
            });
            setProfileSaved(true);
          } catch { /* non-fatal */ }
        }
      } else {
        setError(response.error || 'Failed to create booking');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create booking';
      if (msg.includes('not available') || msg.includes('Conflict')) {
        setError(msg);
      } else {
        addToast('error', msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePrevStep = () => {
    if (step > 1) {
      setStep((step - 1) as BookingStep);
      setError('');
    }
  };

  const handleBookingChange = (field: string, value: any) => {
    setBooking((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const selectedVehicle = vehicles.find((v) => v.id === booking.vehicleId);

  return (
    <div className="app-container">
      {/* Skip to content link */}
      <a href="#main-content" style={{ position: 'absolute', left: '-10000px', top: 'auto', width: '1px', height: '1px', overflow: 'hidden' }} onFocus={(e) => { e.currentTarget.style.position = 'static'; e.currentTarget.style.width = 'auto'; e.currentTarget.style.height = 'auto'; }} onBlur={(e) => { e.currentTarget.style.position = 'absolute'; e.currentTarget.style.left = '-10000px'; e.currentTarget.style.width = '1px'; e.currentTarget.style.height = '1px'; }}>
        Skip to main content
      </a>

      {/* Toast Container */}
      <div className="toast-container" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-item toast-${t.type}`}
          >
            {t.type === 'success' && <Check size={16} aria-hidden="true" />}
            {t.type === 'error' && <X size={16} aria-hidden="true" />}
            {t.type === 'warning' && <AlertTriangle size={16} aria-hidden="true" />}
            {t.message}
          </div>
        ))}
      </div>

      {/* Header - hidden on landing page */}
      {!isLandingPage && (
      <header className="site-header">
        <div className="site-header-inner">
            <h1 className="site-header-title">
              <Link to="/" aria-label="Don's Rental — home" style={{ display: 'inline-flex', alignItems: 'center' }}>
                <Zap size={36} aria-hidden="true" style={{ color: 'var(--color-yellow)' }} fill="var(--color-yellow)" />
              </Link>
            </h1>
          {user && (
            <div className="site-header-user">
              <span>Hello, {user.name || user.email}</span>
              <button
                onClick={handleSignOut}
                className="site-header-signout"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>
      )}

      {/* Main Content */}
      <main id="main-content" className="site-main" tabIndex={-1}>
        <Routes>
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/terms" element={<TermsAndConditions />} />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/list-your-car" element={<ListYourCar />} />
          <Route path="/owner" element={<OwnerDashboard />} />
          <Route path="/owner/auth" element={<OwnerAuth />} />
          <Route path="/owner/leads/:leadId" element={<OwnerLeadAction />} />
          <Route path="/" element={
            <LandingPage
              onBookNow={() => navigate('/book')}
              user={user}
              onRenderGoogleButton={handleRenderGoogleButton}
            />
          } />
          <Route path="/book" element={
            <div className="booking-modal-overlay" role="dialog" aria-modal="true" aria-label="Book your rental" onClick={(e) => { if (e.target === e.currentTarget) navigate('/'); }} onKeyDown={(e) => { if (e.key === 'Escape') navigate('/'); }} tabIndex={-1}>
            <div className="booking-page booking-modal-sheet">
              <button type="button" className="booking-modal-close" aria-label="Close booking" onClick={() => navigate('/')}>✕</button>
              <Link to="/" className="booking-back-link">
                <ArrowLeft size={16} aria-hidden="true" /> Back to Don's Rental
              </Link>

              {/* Driving Stepper */}
        <div style={{ marginBottom: 'var(--space-8)' }}>
          <DrivingStepper
            steps={['Vehicle', 'Dates', 'Licence', 'Your Info', 'Review', 'Confirmed']}
            currentStep={bookingRef ? 6 : step}
          />
        </div>

        {/* Error Alert */}
        {error && (
          <div style={{ marginBottom: 'var(--space-6)' }}>
            <Alert type="error" title="Error">
              <span id="error-message">{error}</span>
            </Alert>
          </div>
        )}

        {/* Chat Banner - Alternative booking method */}
        {!bookingRef && step === 1 && (
          <div className="chat-banner" style={{ 
            background: 'linear-gradient(135deg, var(--color-yellow) 0%, var(--color-yellow-dark) 100%)', 
            backgroundColor: 'var(--color-yellow)', 
            color: 'var(--color-black)', 
            padding: 'var(--space-6)', 
            borderRadius: 'var(--radius-3)', 
            marginBottom: 'var(--space-8)',
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 'var(--space-4)'
          }}>
            <div>
              <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-2)' }}>
                <MessageSquare size={20} aria-hidden="true" style={{ display: 'inline', verticalAlign: 'middle', marginRight: '6px' }} /> Prefer to chat?
              </h2>
              <p style={{ opacity: 0.9, marginBottom: 0 }}>
                Talk to our AI booking assistant to book your rental naturally. Ask questions, get recommendations, and complete your booking through conversation.
              </p>
            </div>
            <Button variant="outline" onClick={() => window.dispatchEvent(new CustomEvent('donrental-open-chat'))} style={{ background: 'transparent', borderColor: 'var(--color-black)', color: 'var(--color-black)' }}>
              Open Chat Assistant
            </Button>
          </div>
        )}

        {/* Step 1: Vehicle + Pricing Packages */}
        {step === 1 && !bookingRef && (
          <div ref={step1Ref} className="step-container">
            <h2 ref={stepHeadingRef} tabIndex={-1} className="step-heading">Choose Your Vehicle</h2>
            {loading ? (
              <div className="vehicle-list" role="status" aria-label="Loading vehicles">
                {[0,1].map(i=>(
                  <div key={i} className="vehicle-card-skeleton" aria-hidden="true">
                    <div className="vehicle-card-skeleton__img loading-shimmer" />
                    <div className="vehicle-card-skeleton__lines">
                      <div className="vehicle-card-skeleton__line loading-shimmer" />
                      <div className="vehicle-card-skeleton__line vehicle-card-skeleton__line--short loading-shimmer" />
                      <div className="vehicle-card-skeleton__line vehicle-card-skeleton__line--short loading-shimmer" />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <>
                <p className="section-desc">Book as a guest — no sign-in required. Pay at pick-up, free cancellation to 24 hours before pickup, drivers 21+. Choose the car first, then your dates.</p>
                {booking.pickupDate && booking.returnDate && calculateTotalDays() > 0 && (
                  <div className="step-section" role="status" aria-label="Estimated cost for your selected dates">
                    <h3 className="section-heading">Your estimated cost</h3>
                    <p className="section-desc">
                      {formatBarbadosDate(booking.pickupDate)} {booking.pickupTime} → {formatBarbadosDate(booking.returnDate)} {booking.returnTime}
                      {' '}· {calculateTotalDays()} rental day{calculateTotalDays() === 1 ? '' : 's'} (24-hour periods)
                    </p>
                    <p className="text-3xl font-extrabold">Bds${calculateTotalCost() || calculateTotalDays() * 120}</p>
                    <p className="section-desc">
                      {appliedPackage()
                        ? (calculateTotalDays() * 120 - appliedPackage()!.totalCost > 0
                          ? `${appliedPackage()!.label} package applied — saves Bds$${calculateTotalDays() * 120 - appliedPackage()!.totalCost} vs Bds$120/day. `
                          : `${appliedPackage()!.label} package applied. `)
                        : `${calculateTotalDays()} × Bds$120/day. `}
                      Estimate only — confirm exact times on the next step. Pay at pick-up.
                    </p>
                  </div>
                )}
                <div className="vehicle-list">
                  {vehicles.map((vehicle) => (
                    <VehicleCard
                      key={vehicle.id}
                      vehicle={vehicle}
                      isSelected={booking.vehicleId === vehicle.id}
                      onSelect={(v) => handleBookingChange('vehicleId', v.id)}
                    />
                  ))}
                </div>
                {(!booking.vehicleId || booking.vehicleId === 'v1') && (
                  <>
                    <h3 className="section-heading">Adjust your trip &amp; save</h3>
                    <p className="section-desc">
                      Optional value packages below your estimate. Tap one to change your return date to that
                      duration — longer can cost less per day, shorter costs less overall. Your estimate above
                      updates straight away.
                    </p>
                    <PricingPackages
                      packages={PRICING_PACKAGES}
                      selectedId={booking.selectedPackage}
                      onSelect={handlePackageSelect}
                      currentDays={booking.pickupDate && booking.returnDate ? calculateTotalDays() : undefined}
                      currentCost={booking.pickupDate && booking.returnDate ? (calculateTotalCost() || calculateTotalDays() * 120) : undefined}
                    />
                    {booking.selectedPackage && (
                      <p className="section-desc">
                        Selected: {PRICING_PACKAGES.find((pkg) => pkg.id === booking.selectedPackage)?.label}.
                        Your return date has been set to {PRICING_PACKAGES.find((pkg) => pkg.id === booking.selectedPackage)?.days} rental day(s). Tap the package again to clear it.
                      </p>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* Step 2: Dates & Pricing */}
        {step === 2 && !bookingRef && (
          <div ref={step2Ref} className="step-container">
            <h2 ref={stepHeadingRef} tabIndex={-1} className="step-heading">Your dates, times &amp; pick-up</h2>
            {widgetEntry ? (
              <div className="step-section" role="status" aria-label="Your car, dates and estimated cost from the homepage">
                <h3 className="section-heading">{selectedVehicle?.name || 'Your car'} — available for your dates</h3>
                <p className="section-desc">{formatBarbadosDate(booking.pickupDate)} → {formatBarbadosDate(booking.returnDate)} · {calculateTotalDays()} rental day{calculateTotalDays() === 1 ? '' : 's'} (24-hour periods)</p>
                <p className="text-3xl font-extrabold">Estimated Bds${calculateTotalCost() || calculateTotalDays() * (selectedVehicle?.rate || 120)}</p>
                <p className="section-desc">{appliedPackage() ? `${appliedPackage()!.label} package applied. ` : ''}Pay at pick-up. Just add your exact times and pick-up spot below — no need to choose the car or dates again.</p>
                <button type="button" className="booking-back-link" onClick={() => { setWidgetEntry(false); setStep(1); }}>Change car or dates</button>
              </div>
            ) : (
              <p className="section-desc">{booking.pickupDate && booking.returnDate
                ? `Your dates: ${formatBarbadosDate(booking.pickupDate)} → ${formatBarbadosDate(booking.returnDate)}. Tap pickup then return on the calendar, or type dates as DD/MM/YYYY, to change them. Nothing advances until you tap Next.`
                : 'No dates are pre-selected. Tap pickup then return on the calendar, or type dates as DD/MM/YYYY. Tap the same date twice for a one-day rental. Nothing advances until you tap Next.'}</p>
            )}

            <div className="step-section">
              <div className="step-form-grid">
                <div className="step-form-fields">
                  <div className="form-row-2">
                    {!widgetEntry && <Input
                      label="Pick-up Date (DD/MM/YYYY) *"
                      placeholder="15/06/2027"
                      value={typedPickup}
                      onChange={(e) => { setTypedPickup(e.target.value); handleBookingChange('pickupDate', parseTypedDate(e.target.value) || undefined); }}
                    />}
                    
                    <Input
                      label="Pick-up Time *"
                      variant="time"
                      value={booking.pickupTime}
                      onChange={(e) => handleBookingChange('pickupTime', e.target.value)}
                    />
                    
                    {!widgetEntry && <Input
                      label="Return Date (DD/MM/YYYY) *"
                      placeholder="16/06/2027"
                      value={typedReturn}
                      onChange={(e) => { setTypedReturn(e.target.value); handleBookingChange('returnDate', parseTypedDate(e.target.value) || undefined); }}
                    />}
                    
                    <Input
                      label="Return Time *"
                      variant="time"
                      value={booking.returnTime}
                      onChange={(e) => handleBookingChange('returnTime', e.target.value)}
                    />
                  </div>
                  {!widgetEntry && (booking.pickupDate || booking.returnDate) && (
                    <p className="section-desc">Selected: {formatBarbadosDate(booking.pickupDate)} → {formatBarbadosDate(booking.returnDate)}</p>
                  )}
                  <Input
                    label="Pick-up Location *"
                    placeholder="e.g., Airport, Bridgetown, your hotel"
                    value={booking.pickupLocation}
                    onChange={(e) => handleBookingChange('pickupLocation', e.target.value)}
                  />
                  <Input
                    label="Drop-off Location"
                    placeholder="Leave blank if same as pick-up"
                    value={booking.dropoffLocation}
                    onChange={(e) => handleBookingChange('dropoffLocation', e.target.value)}
                  />
                </div>
                
                {!widgetEntry && <div className="step-calendar-section">
                  <h3 className="section-heading-sm">
                    <Calendar size={18} /> Availability
                  </h3>
                  <AvailabilityCalendar
                    onDateSelect={(date) => {
                      handleBookingChange('pickupDate', date);
                      handleBookingChange('returnDate', date);
                      setTypedPickup(typedDateValue(date));
                      setTypedReturn(typedDateValue(date));
                    }}
                    onRangeSelect={(start, end) => {
                      handleBookingChange('pickupDate', start);
                      handleBookingChange('returnDate', end);
                      setTypedPickup(typedDateValue(start));
                      setTypedReturn(typedDateValue(end));
                    }}
                    onClear={() => {
                      handleBookingChange('pickupDate', undefined);
                      handleBookingChange('returnDate', undefined);
                      setTypedPickup('');
                      setTypedReturn('');
                    }}
                    selectedPickup={booking.pickupDate}
                    selectedReturn={booking.returnDate}
                  />
                </div>}
              </div>

              {widgetEntry && (!booking.vehicleId || booking.vehicleId === 'v1') && (
                <div className="step-section" aria-label="Value packages">
                  <h3 className="section-heading">Save more — adjust your trip</h3>
                  <p className="section-desc">Optional value packages below your estimate: stay longer for less per day, or shorten to spend less overall. Tap one and your return date and estimate above update instantly.</p>
                  <PricingPackages packages={PRICING_PACKAGES} selectedId={booking.selectedPackage} onSelect={handlePackageSelect} currentDays={calculateTotalDays()} currentCost={calculateTotalCost() || calculateTotalDays() * 120} />
                </div>
              )}

              {/* Live availability status */}
              {booking.pickupDate && booking.returnDate && (
                <div
                  className={`availability-status ${dateAvailability.loading ? 'loading' : dateAvailability.available ? 'available' : 'unavailable'}`}
                  role="status"
                  aria-live="polite"
                >
                  {dateAvailability.loading ? (
                    <Spinner size="sm" />
                  ) : dateAvailability.available ? (
                    <CircleCheck size={20} aria-hidden="true" />
                  ) : (
                    <X size={20} aria-hidden="true" />
                  )}
                  <span>
                    {dateAvailability.loading ? 'Checking availability...' : dateAvailability.message}
                  </span>
                </div>
              )}
              
              {!widgetEntry && selectedVehicle && booking.pickupDate && booking.returnDate && (
                <div className="step-section">
                  <PricingBreakdown
                    vehicleName={selectedVehicle.name}
                    totalDays={calculateTotalDays()}
                    dailyRate={selectedVehicle.rate}
                    totalCost={calculateTotalCost()}
                    packageLabel={appliedPackage()?.label}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Step 3: License Verification */}
        {step === 3 && !bookingRef && (
          <div ref={step3Ref} className="step-container">
            <h2 ref={stepHeadingRef} tabIndex={-1} className="step-heading">Driver's Licence</h2>
            <p className="section-desc">
              Type your licence details manually, or upload a photo and we will try to read them.
              A licence photo is required before confirmation, but it does not lock manual entry.
            </p>
            {scanningLicense ? (
              <div style={{ marginBottom: 'var(--space-4)' }} role="status" aria-live="polite">
                <Spinner message="Saving licence photo and reading details..." size="sm" />
              </div>
            ) : licenseScan.message ? (
              <div style={{ marginBottom: 'var(--space-4)' }}>
                <Alert
                  type={licenseScan.status === 'success' ? 'success' : licenseScan.status === 'partial' ? 'warning' : 'error'}
                  title={licenseScan.status === 'success' ? 'Licence read' : licenseScan.status === 'partial' ? 'Some details read' : 'Enter details manually'}
                >
                  {licenseScan.message}
                </Alert>
              </div>
            ) : null}
            <div className="step-form-fields" style={{ maxWidth: '600px' }}>
              <LicenseVerificationForm
                scanStatus={licenseScan.status}
                data={{
                  licenseNumber: booking.licenseNumber || '',
                  licenseExpiry: booking.licenseExpiry || '',
                  licenseIssuer: booking.licenseIssuer || '',
                  licenseClass: booking.licenseClass || '',
                  dateOfBirth: booking.dateOfBirth || '',
                  licenseIssueDate: booking.licenseIssueDate || '',
                  additionalDriverName: booking.additionalDriverName || '',
                  additionalDriverLicenseNumber: booking.additionalDriverLicenseNumber || '',
                  photoUrl: capturedPhotoPreview || undefined,
                }}
                onChange={(field, value) => {
                  const fieldMap: Record<string, string> = {
                    licenseNumber: 'licenseNumber',
                    licenseExpiry: 'licenseExpiry',
                    licenseIssuer: 'licenseIssuer',
                    licenseClass: 'licenseClass',
                    dateOfBirth: 'dateOfBirth',
                    licenseIssueDate: 'licenseIssueDate',
                    additionalDriverName: 'additionalDriverName',
                    additionalDriverLicenseNumber: 'additionalDriverLicenseNumber',
                  };
                  handleBookingChange(fieldMap[field], value);
                }}
                onPhotoCapture={(file) => {
                  const reader = new FileReader();
                  reader.onload = (e) => {
                    const dataUrl = e.target?.result as string;
                    handleLicenseScan(dataUrl);
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </div>
          </div>
        )}

        {/* Step 4: Personal Information */}
        {step === 4 && !bookingRef && (
          <div ref={step4Ref} className="step-container">
            <h2 ref={stepHeadingRef} tabIndex={-1} className="step-heading">Your Information</h2>
            <p className="section-desc">
              {licenseScan.status === 'success'
                ? 'Your details were read from your licence scan. Please review and correct anything that is wrong.'
                : licenseScan.status === 'partial'
                  ? 'Only some details could be read from your licence. Please complete anything missing and correct anything that is wrong.'
                  : licenseScan.status === 'failed'
                    ? 'No details could be read from your licence scan, so please enter your information below.'
                    : 'Please enter your information below.'}
            </p>
            <div className="step-form-fields" style={{ maxWidth: '600px' }}>
              <PersonalInfoForm
                data={{
                  name: booking.customerName || '',
                  email: booking.customerEmail || '',
                  phone: booking.customerPhone || '',
                  address: booking.customerAddress || '',
                }}
                onChange={(field, value) => {
                  const fieldMap: Record<string, string> = {
                    name: 'customerName',
                    email: 'customerEmail',
                    phone: 'customerPhone',
                    address: 'customerAddress',
                  };
                  handleBookingChange(fieldMap[field], value);
                }}
              />
            </div>
          </div>
        )}

        {/* Step 5: Review & Confirm */}
        {step === 5 && !bookingRef && (
          <div ref={step5Ref} className="step-container step-container-narrow">
            <h2 ref={stepHeadingRef} tabIndex={-1} className="step-heading">Review & Confirm</h2>
            <BookingSummary
              booking={{
                ...booking,
                totalDays: calculateTotalDays(),
                totalCost: calculateTotalCost(),
              }}
              vehicle={selectedVehicle}
              capturedPhotoPreview={capturedPhotoPreview}
              onEdit={(s) => setStep(s as BookingStep)}
            />

            {/* T&C Acceptance */}
            <div className="tc-acceptance">
              <label>
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  aria-required="true"
                />
                <span>
                  I have read and agree to the{' '}
                  <a href="/terms" target="_blank" rel="noopener noreferrer">Terms &amp; Conditions</a>
                  {' '}and{' '}
                  <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
                  I understand the rental agreement, cancellation policy, and liability terms.
                </span>
              </label>
            </div>
          </div>
        )}

        {/* Success State */}
        {bookingRef && (
          <div ref={confirmRef} className="step-container step-container-narrow">
            <BookingConfirmation
              bookingRef={bookingRef}
              email={booking.customerEmail || ''}
              photoUrl={booking.licensePhotoUrl || ''}
              headingRef={stepHeadingRef}
              pendingOwner={pendingOwner}
              responseWindowHours={responseWindowHours}
              booking={{ ...booking, totalDays: calculateTotalDays(), totalCost: calculateTotalCost() }}
              vehicle={selectedVehicle}
            />

            {/* Profile Creation Prompt */}
            {!user && !profileSaved && (
              <div className="profile-prompt profile-prompt-signin">
                <h3>Speed up your next booking?</h3>
                <p>Sign in with Google to save your info. Next time, your details will auto-fill — no typing required.</p>
                <div id="google-signin-button" style={{ display: 'inline-block' }}></div>
              </div>
            )}

            {user && !profileSaved && (
              <div className="profile-prompt profile-prompt-save">
                <h3>Save your info for next time?</h3>
                <p>We'll save your name, phone, and licence details from this booking so you don't have to type them again.</p>
                <Button variant="primary" onClick={handleSaveProfile} style={{ marginRight: 'var(--space-3)' }}>
                  Save My Info
                </Button>
                <Button variant="outline" onClick={handleSignOut}>
                  Not now
                </Button>
              </div>
            )}

            {profileSaved && (
              <div className="profile-saved">
                <p>
                  <Check size={16} style={{ display: 'inline', verticalAlign: 'middle', marginRight: '4px' }} /> Profile saved! Your info will auto-fill on your next visit.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Navigation Buttons */}
        {!bookingRef && (
          <div className="nav-buttons">
            <Button
              variant="outline"
              onClick={handlePrevStep}
              disabled={step === 1 || (widgetEntry && step === 2)}
            >
              <ArrowLeft size={16} /> Back
            </Button>
            <Button
              variant="primary"
              onClick={handleNextStep}
              isLoading={loading}
            >
              {step === 5 ? <><Check size={16} /> {selectedVehicle?.requiresOwnerConfirmation ? 'Request Booking' : 'Confirm Booking'}</> : <>Next <ArrowRight size={16} /></>}
            </Button>
          </div>
        )}

        {/* Booking submission loader */}
        {!bookingRef && loading && step === 5 && (
          <div style={{ marginTop: 'var(--space-6)' }}>
            <DrivingLoader message="Booking your rental..." />
          </div>
        )}

        {bookingRef && (
          <div className="post-confirmation-actions">
            <Button
              variant="primary"
              onClick={() => navigate('/book')}
              style={{ flex: 1 }}
            >
              Book Another Vehicle
            </Button>
          </div>
        )}
            </div>
            </div>
          } />
          <Route path="/how-it-works" element={<LandingPage onBookNow={() => navigate('/book')} user={user} onRenderGoogleButton={handleRenderGoogleButton} />} />
          <Route path="*" element={(
            <div style={{ backgroundColor: '#0a0a0a', color: '#fff', minHeight: '70vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: '48px 24px' }}>
              <img src="/dons-rental-logo.png" alt="Don's Rental" style={{ height: 72, width: 'auto', marginBottom: 24 }} />
              <h2 style={{ textTransform: 'uppercase', fontSize: 'clamp(2rem,6vw,3.5rem)', margin: '0 0 12px' }}>Wrong turn.</h2>
              <p style={{ color: 'rgba(255,255,255,0.7)', marginBottom: 28 }}>That page does not exist. The cars are this way.</p>
              <Link to="/book" style={{ backgroundColor: 'var(--color-yellow)', color: '#0a0a0a', fontWeight: 800, textTransform: 'uppercase', padding: '14px 28px', textDecoration: 'none' }}>Book a car</Link>
            </div>
          )} />
        </Routes>
      </main>

      {/* Chat Widget */}
      <ChatWidget />

      {/* Footer - hidden on landing page */}
      {!isLandingPage && (
      <footer className="site-footer">
        <div className="site-footer-inner">
          <img src="/dons-rental-logo.png" alt="Don's Rental" style={{ height: 84, width: 'auto', marginBottom: 'var(--space-4)' }} />
          <p className="site-footer-links">
            <a href="/terms">Terms &amp; Conditions</a>
            {' | '}
            <a href="/privacy">Privacy Policy</a>
            {' | '}
            <Link to="/list-your-car">List your car</Link>
            {' | '}
            <a href="mailto:bookings@onlineverywhere.com">bookings@onlineverywhere.com</a>
            {' | '}
            <a href="tel:+12462682842">+1 (246) 268-2842</a>
          </p>
          <p className="site-footer-copy">
            © 2026 Don's Rental — Barbados. All rights reserved.
          </p>
        </div>
      </footer>
      )}

    </div>
  );
}

export default App;
