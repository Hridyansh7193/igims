import React, { useState, useEffect } from 'react';
import {
  Lock,
  User,
  Users,
  CreditCard,
  Tag,
  CheckCircle2,
  AlertCircle,
  Copy,
  Download,
  Mail,
  ChevronRight,
  LogOut,
  Sparkles,
  Ticket,
  Plus,
  Minus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldAlert,
  Check,
  ExternalLink,
  Edit2,
} from 'lucide-react';
import QRCode from 'qrcode';
import { openRazorpayCheckout } from '../lib/razorpay';
import { validatePromoCodeOnline } from '../lib/promoService';
import { calculateDefaultGroupOffer } from '../constants/promoCodes';

const STORAGE_KEY = 'crx_booking_portal_session';

export default function BookingPortalPage({ setPage }) {
  // Authentication State
  const [session, setSession] = useState(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  });

  const [loginId, setLoginId] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState(null);

  // Portal Navigation Tab
  const [activeTab, setActiveTab] = useState('new'); // 'new' | 'history'

  // Booking Form State
  const [regType, setRegType] = useState('SINGLE'); // 'SINGLE' | 'GROUP'
  const [groupSize, setGroupSize] = useState(2);
  const [activeMemberTab, setActiveMemberTab] = useState(0);

  const [leadForm, setLeadForm] = useState({
    first_name: '',
    surname: '',
    phone_number: '',
    email: '',
    college_name: '',
    city_of_college: '',
    state_of_college: '',
  });

  const [groupMembers, setGroupMembers] = useState(() =>
    Array.from({ length: 9 }, () => ({
      first_name: '',
      surname: '',
      phone_number: '',
      email: '',
      college_name: '',
      city_of_college: '',
      state_of_college: '',
    }))
  );

  // Promo Code State
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoError, setPromoError] = useState(null);
  const [promoMessage, setPromoMessage] = useState(null);

  // Manual payment override
  const [manualPaymentId, setManualPaymentId] = useState('');
  const [showManualPay, setShowManualPay] = useState(false);

  // Submission State
  const [bookingLoading, setBookingLoading] = useState(false);
  const [bookingError, setBookingError] = useState(null);
  const [completedBooking, setCompletedBooking] = useState(null);
  const [qrCodeDataUrls, setQrCodeDataUrls] = useState({});

  // History State
  const [historyList, setHistoryList] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Verification & Fraud Check State
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResult, setSearchResult] = useState(null);
  const [searchError, setSearchError] = useState(null);
  const [resendingMap, setResendingMap] = useState({});
  const [resendStatusMap, setResendStatusMap] = useState({});
  const [bulkResendLoading, setBulkResendLoading] = useState(false);
  const [bulkResendStatus, setBulkResendStatus] = useState(null);
  const [bulkAssignEmailsInput, setBulkAssignEmailsInput] = useState('');
  const [showBulkAssignBar, setShowBulkAssignBar] = useState(false);
  const [editEmailMap, setEditEmailMap] = useState({});
  const [showEditEmailMap, setShowEditEmailMap] = useState({});
  const [verifyQRs, setVerifyQRs] = useState({});
  const [showMissingModal, setShowMissingModal] = useState(false);
  const [missingBulkEmails, setMissingBulkEmails] = useState('');
  const [showQuickGroupEmails, setShowQuickGroupEmails] = useState(true);
  const [groupBulkEmailsInput, setGroupBulkEmailsInput] = useState('');
  const buildDefaultMissingForm = (overrides = {}) => ({
    razorpay_payment_id: '',
    attendee_name: '',
    attendee_email: '',
    attendee_phone: '',
    attendee_college: '',
    promo_code: '',
    amount_paid: 2000,
    pass_count: 1,
    use_same_details: false,
    allow_additional: false,
    members: [],
    ...overrides,
  });
  const [missingForm, setMissingForm] = useState(() => buildDefaultMissingForm());
  const [missingLoading, setMissingLoading] = useState(false);
  const [missingMessage, setMissingMessage] = useState(null);
  const [missingError, setMissingError] = useState(null);
  const [syncLoading, setSyncLoading] = useState(false);
  const [recoverLoading, setRecoverLoading] = useState(false);
  const [syncMessage, setSyncMessage] = useState(null);
  const [syncError, setSyncError] = useState(null);

  // Accommodation & BR/Ticket Audit State
  const [accList, setAccList] = useState([]);
  const [accSearch, setAccSearch] = useState('');
  const [accGenderFilter, setAccGenderFilter] = useState('ALL');
  const [auditData, setAuditData] = useState(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditFixing, setAuditFixing] = useState(false);
  const [auditError, setAuditError] = useState(null);
  const [auditMessage, setAuditMessage] = useState(null);

  // Calculate Group Offer and Pricing
  const totalDelegates = regType === 'SINGLE' ? 1 : Math.max(1, Number(groupSize) || 1);
  const groupOffer = regType === 'GROUP'
    ? calculateDefaultGroupOffer(totalDelegates)
    : {
        totalMembers: 1,
        freeMembers: 0,
        payableMembers: 1,
        free: 0,
        payable: 1,
        baseTotal: 2000,
        groupDiscount: 0,
        discountAmount: 0,
        groupPayable: 2000,
        payableTotal: 2000,
        pricePerPerson: 2000,
      };

  const payableSubtotal = Number(groupOffer.payableTotal ?? groupOffer.groupPayable ?? (totalDelegates * 2000)) || 0;
  const groupDiscount = Number(groupOffer.discountAmount ?? groupOffer.groupDiscount ?? 0) || 0;

  // Calculate Promo Discount
  const rawPromoVal = Number(appliedPromo?.value ?? appliedPromo?.discount_percent) || 0;
  const couponDiscount = appliedPromo
    ? (appliedPromo.type === 'percent'
        ? Math.round((payableSubtotal * rawPromoVal) / 100)
        : Math.min(payableSubtotal, rawPromoVal))
    : 0;

  const validCouponDiscount = isNaN(couponDiscount) ? 0 : Math.max(0, couponDiscount);
  const totalDiscount = groupDiscount + validCouponDiscount;
  const finalPayable = Math.max(0, payableSubtotal - validCouponDiscount);

  // Handle Login
  const handleLogin = async (e) => {
    e.preventDefault();
    if (!loginId.trim() || !loginPassword.trim()) {
      setLoginError('Please enter both Portal ID and Password.');
      return;
    }

    setLoginLoading(true);
    setLoginError(null);

    const normUser = loginId.trim().toLowerCase();
    const enteredPass = loginPassword.trim();

    try {
      const res = await fetch('/api/portal-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login',
          username: normUser,
          password: enteredPass,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success && data.token) {
        const sess = {
          token: data.token,
          username: data.username,
          time: Date.now(),
        };
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(sess));
        setSession(sess);
        return;
      } else {
        setLoginError(data.message || data.error || 'Invalid Portal ID or Password.');
      }
    } catch (err) {
      setLoginError('Failed to connect to authentication service. Try again.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    sessionStorage.removeItem(STORAGE_KEY);
    setSession(null);
  };

  // Apply Lead college to all members
  const applyLeadCollegeToAll = () => {
    setGroupMembers((prev) =>
      prev.map((m) => ({
        ...m,
        college_name: leadForm.college_name,
        city_of_college: leadForm.city_of_college,
        state_of_college: leadForm.state_of_college,
      }))
    );
  };

  // Apply Promo Code
  const handleApplyPromo = async (e) => {
    if (e) e.preventDefault();
    setPromoError(null);
    setPromoMessage(null);
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setPromoError('Please enter a promo code.');
      return;
    }

    setPromoLoading(true);
    try {
      const res = await validatePromoCodeOnline(code, {
        payableMembers: Number(groupOffer.payableMembers ?? groupOffer.payable ?? totalDelegates) || 1,
        payableSubtotal: Number(payableSubtotal) || (totalDelegates * 2000),
      });

      if (res && res.valid && res.promo) {
        setAppliedPromo(res.promo);
        setPromoMessage(res.message);
        setPromoError(null);
      } else {
        setAppliedPromo(null);
        setPromoError(res?.message || 'Invalid or expired promo code.');
      }
    } catch (_) {
      setPromoError('Could not verify promo code.');
    } finally {
      setPromoLoading(false);
    }
  };

  const handleRemovePromo = () => {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError(null);
    setPromoMessage(null);
  };

  // Fetch Booking History
  const fetchHistory = async () => {
    if (!session?.token) return;
    setHistoryLoading(true);
    try {
      const res = await fetch('/api/portal-booking?action=list-bookings', {
        headers: { 'x-portal-token': session.token },
      });
      const data = await res.json();
      if (res.ok && data.bookings) {
        setHistoryList(data.bookings);
      }
    } catch (_) {}
    finally {
      setHistoryLoading(false);
    }
  };

  const fetchAccommodationsRoster = async () => {
    if (!session?.token) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await fetch('/api/portal-booking', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-portal-token': session.token,
        },
        body: JSON.stringify({ action: 'list-accommodations' }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setAccList(data.accommodations || []);
      } else {
        setAuditError(data.error || 'Failed to load accommodations list.');
      }
    } catch (err) {
      setAuditError(err.message);
    } finally {
      setAuditLoading(false);
    }
  };

  const handleRunAuditAndFix = async ({ fix = false, fixScope = 'all' } = {}) => {
    if (!session?.token) return;
    if (fix) setAuditFixing(true);
    else setAuditLoading(true);
    setAuditError(null);
    setAuditMessage(null);
    try {
      const res = await fetch('/api/portal-booking', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-portal-token': session.token,
        },
        body: JSON.stringify({
          action: 'audit-and-fix-all',
          fix,
          fix_scope: fixScope,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setAuditError(data.error || 'Audit failed.');
      } else {
        setAuditData(data);
        if (Array.isArray(data.accommodations)) {
          setAccList(data.accommodations);
        }
        if (fix && data.fixActions) {
          const fa = data.fixActions;
          const parts = [
            `Accommodations recovered: ${fa.accommodationsRecovered?.length || 0}`,
            `Wrong BR tickets removed: ${fa.wrongBrTicketsRemoved?.length || 0}`,
            `Missing BR payments recovered: ${fa.brRecovered?.length || 0}`,
          ];
          if (fa.reconciliationsRepaired > 0) parts.push(`Reconciliations repaired: ${fa.reconciliationsRepaired}`);
          setAuditMessage(parts.join(' · '));
        } else {
          const s = data.summary || {};
          setAuditMessage(
            `Scanned ${s.razorpayCapturedCount || 0} Razorpay payments: ${s.totalAccommodationsInDb || 0} accommodations saved, ${s.missingAccommodationCount || 0} missing, ${s.wronglyIssuedBrCount || 0} wrongly issued BRs, ${s.missingBrCount || 0} missing BRs, ${s.countMismatchBrCount || 0} count mismatches.`
          );
        }
      }
    } catch (err) {
      setAuditError(err.message);
    } finally {
      setAuditLoading(false);
      setAuditFixing(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'history') {
      fetchHistory();
    } else if (activeTab === 'accommodation') {
      fetchAccommodationsRoster();
    }
  }, [activeTab]);

  // Handle Search for Reconciliation
  const handleSearchReconciliation = async (e) => {
    if (e) e.preventDefault();
    if (!searchQuery.trim()) {
      setSearchError('Please enter a Razorpay Payment ID, Email, Phone, Name, or Ticket Number.');
      return;
    }
    setSearchLoading(true);
    setSearchError(null);
    setSearchResult(null);
    try {
      const res = await fetch('/api/portal-booking', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-portal-token': session?.token || '',
        },
        body: JSON.stringify({
          action: 'search-reconciliation',
          query: searchQuery.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setSearchError(data.error || 'Search failed. Please try again.');
        return;
      }
      setSearchResult(data);

      // Generate QRs for any tickets found
      if (Array.isArray(data.tickets) && data.tickets.length > 0) {
        const qrs = {};
        for (const t of data.tickets) {
          if (t.qr_token) {
            try {
              qrs[t.ticket_number] = await QRCode.toDataURL(t.qr_token, {
                width: 300,
                margin: 2,
                color: { dark: '#000000', light: '#ffffff' },
              });
            } catch (_) {}
          }
        }
        setVerifyQRs(qrs);
      }
    } catch (err) {
      setSearchError('Error performing search: ' + err.message);
    } finally {
      setSearchLoading(false);
    }
  };

  // Handle Resend Pass Email
  const handleResendPassEmail = async (ticketNumber) => {
    if (!ticketNumber) return;
    const emailOverride = (editEmailMap[ticketNumber] || '').trim();
    setResendingMap((prev) => ({ ...prev, [ticketNumber]: true }));
    setResendStatusMap((prev) => ({ ...prev, [ticketNumber]: null }));
    try {
      const res = await fetch('/api/portal-booking', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-portal-token': session?.token || '',
        },
        body: JSON.stringify({
          action: 'resend-pass',
          ticket_number: ticketNumber,
          email_override: emailOverride || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setResendStatusMap((prev) => ({
          ...prev,
          [ticketNumber]: { success: false, message: data.error || 'Failed to resend pass email.' },
        }));
      } else {
        setResendStatusMap((prev) => ({
          ...prev,
          [ticketNumber]: { success: true, message: data.message || 'Pass email re-sent successfully!' },
        }));
        // Update ticket email in searchResult view if overridden
        if (emailOverride && searchResult?.tickets) {
          setSearchResult((prev) => ({
            ...prev,
            tickets: prev.tickets.map((t) =>
              t.ticket_number === ticketNumber ? { ...t, attendee_email: emailOverride } : t
            ),
          }));
        }
      }
    } catch (err) {
      setResendStatusMap((prev) => ({
        ...prev,
        [ticketNumber]: { success: false, message: err.message },
      }));
    } finally {
      setResendingMap((prev) => ({ ...prev, [ticketNumber]: false }));
    }
  };

  const openMissingPassModal = (overrides = {}) => {
    setMissingError(null);
    setMissingMessage(null);
    setMissingBulkEmails('');
    setMissingForm(buildDefaultMissingForm(overrides));
    setShowMissingModal(true);
  };

  const parseBulkEmailList = (raw) =>
    String(raw || '')
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));

  const updateMissingPassCount = (rawCount) => {
    const parsed = Math.min(50, Math.max(1, Number.parseInt(rawCount, 10) || 1));
    setMissingForm((prev) => {
      const nextMembers = Array.from({ length: parsed }, (_, idx) => {
        const existing = prev.members?.[idx];
        return existing || { name: '', email: '', phone: '', college: '' };
      });
      return {
        ...prev,
        pass_count: parsed,
        members: nextMembers,
      };
    });
  };

  // Handle Bulk Resend All Passes for a Payment / Search Group (supports per-pass email overrides)
  const handleResendAllPasses = async (razorpayPaymentId, ticketList = []) => {
    const ticketNumbers = (ticketList || []).map((t) => t.ticket_number).filter(Boolean);
    if (!razorpayPaymentId && ticketNumbers.length === 0) return;

    const emailOverrides = {};
    for (const t of ticketList || []) {
      const candidateEmail = (editEmailMap[t.ticket_number] ?? '').trim().toLowerCase();
      if (candidateEmail) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateEmail)) {
          setBulkResendStatus({
            success: false,
            message: `Invalid email "${candidateEmail}" on ticket ${t.ticket_number}.`,
          });
          return;
        }
        emailOverrides[t.ticket_number] = candidateEmail;
      }
    }

    setBulkResendLoading(true);
    setBulkResendStatus(null);
    try {
      const res = await fetch('/api/portal-booking', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-portal-token': session?.token || '',
        },
        body: JSON.stringify({
          action: 'resend-all-passes',
          razorpay_payment_id: razorpayPaymentId || undefined,
          ticket_numbers: ticketNumbers,
          email_overrides: emailOverrides,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setBulkResendStatus({
          success: false,
          message: data.error || 'Failed to bulk resend passes.',
        });
      } else {
        setBulkResendStatus({
          success: true,
          message: data.message || `Sent ${data.sent_count || ticketNumbers.length} pass email(s).`,
        });

        const updatedEmailsByTicket = {};
        if (data.per_ticket && typeof data.per_ticket === 'object' && !Array.isArray(data.per_ticket)) {
          setResendStatusMap((prev) => {
            const next = { ...prev };
            Object.entries(data.per_ticket).forEach(([tn, item]) => {
              if (!tn || !item) return;
              if (item.email) updatedEmailsByTicket[tn] = item.email;
              next[tn] = {
                success: !!item.success,
                message: item.message || (item.success ? 'Sent' : 'Failed to send'),
              };
            });
            return next;
          });
        }

        if (Object.keys(updatedEmailsByTicket).length > 0 && searchResult?.tickets) {
          setSearchResult((prev) =>
            prev
              ? {
                  ...prev,
                  tickets: (prev.tickets || []).map((t) =>
                    updatedEmailsByTicket[t.ticket_number]
                      ? { ...t, attendee_email: updatedEmailsByTicket[t.ticket_number] }
                      : t
                  ),
                }
              : prev
          );
          setShowEditEmailMap({});
        }
      }
    } catch (err) {
      setBulkResendStatus({ success: false, message: err.message });
    } finally {
      setBulkResendLoading(false);
    }
  };

  // Handle Issue Missing Pass (Single or Multi-Pass) for Confirmed Payment
  const handleIssueMissingPass = async (e) => {
    if (e) e.preventDefault();
    if (!missingForm.razorpay_payment_id.trim() || !missingForm.attendee_name.trim() || !missingForm.attendee_email.trim()) {
      setMissingError('Please fill in Payment ID, Attendee Name, and Lead Email.');
      return;
    }
    const count = Math.min(50, Math.max(1, Number.parseInt(missingForm.pass_count, 10) || 1));

    let customMembers;
    if (!missingForm.use_same_details && count > 1) {
      customMembers = [];
      for (let idx = 0; idx < count; idx++) {
        const m = missingForm.members?.[idx] || {};
        const rowEmail = (m.email || '').trim().toLowerCase();
        if (rowEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rowEmail)) {
          setMissingError(`Pass #${idx + 1} has an invalid email address: "${rowEmail}".`);
          return;
        }
        customMembers.push({
          name: (m.name || '').trim() || missingForm.attendee_name.trim(),
          email: rowEmail || missingForm.attendee_email.trim().toLowerCase(),
          phone: (m.phone || '').trim() || missingForm.attendee_phone.trim(),
          college: (m.college || '').trim() || missingForm.attendee_college.trim(),
        });
      }
    }

    setMissingLoading(true);
    setMissingError(null);
    setMissingMessage(null);
    try {
      const res = await fetch('/api/portal-booking', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-portal-token': session?.token || '',
        },
        body: JSON.stringify({
          action: 'issue-missing-pass',
          razorpay_payment_id: missingForm.razorpay_payment_id.trim(),
          attendee_name: missingForm.attendee_name.trim(),
          attendee_email: missingForm.attendee_email.trim(),
          attendee_phone: missingForm.attendee_phone.trim(),
          attendee_college: missingForm.attendee_college.trim(),
          promo_code: missingForm.promo_code.trim(),
          amount_paid: Number(missingForm.amount_paid) || 2000,
          pass_count: count,
          allow_additional: !!missingForm.allow_additional,
          members: customMembers,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setMissingError(data.error || 'Failed to issue missing pass.');
      } else {
        setMissingMessage(data.message || `Issued and emailed ${count} pass(es) successfully!`);
        setSearchQuery(missingForm.razorpay_payment_id.trim());
        setTimeout(() => {
          setShowMissingModal(false);
          handleSearchReconciliation();
        }, 1200);
      }
    } catch (err) {
      setMissingError(err.message);
    } finally {
      setMissingLoading(false);
    }
  };

  // Handle Sync All Historical Reconciliations
  const handleSyncAllReconciliations = async () => {
    setSyncLoading(true);
    setSyncMessage(null);
    setSyncError(null);
    try {
      const res = await fetch('/api/portal-booking', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-portal-token': session?.token || '',
        },
        body: JSON.stringify({ action: 'sync-all-reconciliations' }),
      });
      const text = await res.text();
      let data = {};
      try { data = JSON.parse(text); } catch (_) {
        throw new Error(`Server returned HTTP ${res.status}`);
      }
      if (res.ok && data.success) {
        setSyncMessage(data.message || 'All historical payments synced successfully!');
      } else {
        setSyncError(data.error || 'Failed to sync');
      }
    } catch (err) {
      setSyncError('Error syncing: ' + err.message);
    } finally {
      setSyncLoading(false);
    }
  };

  // Recover missing BR passes & emails from the last 50 Razorpay payments in fast batches
  const handleRecoverFromRazorpay = async () => {
    setRecoverLoading(true);
    setSyncMessage('Checking last 50 Razorpay transactions...');
    setSyncError(null);

    const allRecovered = [];
    const allFailed = [];
    const excludeIds = [];
    let checkedTotal = 0;

    try {
      let hasMore = true;
      let batchNum = 0;

      while (hasMore && batchNum < 25) {
        batchNum += 1;
        const res = await fetch('/api/portal-booking', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-portal-token': session?.token || '',
          },
          body: JSON.stringify({
            action: 'reconcile-razorpay-captured',
            scanCount: 50,
            batchLimit: 4,
            minAmountInr: 700,
            excludeIds,
          }),
        });

        const rawText = await res.text();
        let data = null;
        try {
          data = JSON.parse(rawText);
        } catch (_) {
          throw new Error(`Batch ${batchNum} returned HTTP ${res.status} (server timeout or invalid response).`);
        }

        if (!res.ok || !data?.success) {
          throw new Error(data?.error || `Failed to recover from Razorpay (HTTP ${res.status})`);
        }

        checkedTotal = data.checked_payments || checkedTotal;
        if (Array.isArray(data.skipped_ids)) {
          for (const sid of data.skipped_ids) {
            if (sid) excludeIds.push(sid);
          }
        }
        if (Array.isArray(data.recovered)) {
          allRecovered.push(...data.recovered);
        }
        if (Array.isArray(data.failed)) {
          for (const f of data.failed) {
            allFailed.push(f);
            if (f.payment_id) excludeIds.push(f.payment_id);
          }
        }

        hasMore = Boolean(data.has_more);
        if (hasMore) {
          const preview = allRecovered
            .slice(-6)
            .map((r) => r.email || r.name)
            .join(', ');
          setSyncMessage(
            `Recovered ${allRecovered.length} pass(es) so far${preview ? ` (${preview})` : ''} — processing next batch (${data.remaining_candidates || 'more'} left to inspect)...`
          );
        }
      }

      if (allRecovered.length > 0) {
        const listNote = allRecovered
          .map((r) => `${r.email || r.name}: ${(r.ticket_numbers || []).join(', ')}`)
          .join(' | ');
        setSyncMessage(`Recovered ${allRecovered.length} missing BR payment(s) and dispatched QR emails! (${listNote})`);
      } else {
        setSyncMessage(`All ${checkedTotal} captured Razorpay BR payments are already recorded in the database.`);
      }

      if (allFailed.length > 0) {
        setSyncError(`Failed for ${allFailed.length} payment(s): ${allFailed.map((f) => `${f.payment_id} (${f.error})`).join(', ')}`);
      }
    } catch (err) {
      if (allRecovered.length > 0) {
        setSyncMessage(
          `Partially recovered ${allRecovered.length} pass(es) before interruption (${allRecovered.map((r) => r.email || r.name).join(', ')}). Click again to continue.`
        );
      } else {
        setSyncMessage(null);
      }
      setSyncError('Error recovering payments: ' + err.message);
    } finally {
      setRecoverLoading(false);
    }
  };

  // Construct Candidates Array
  const compileCandidates = () => {
    const list = [
      {
        first_name: leadForm.first_name.trim(),
        surname: leadForm.surname.trim(),
        phone_number: leadForm.phone_number.trim(),
        email: leadForm.email.trim().toLowerCase(),
        college_name: leadForm.college_name.trim(),
        city_of_college: leadForm.city_of_college.trim(),
        state_of_college: leadForm.state_of_college.trim(),
      },
    ];

    if (regType === 'GROUP') {
      const membersCount = groupSize - 1;
      for (let i = 0; i < membersCount; i++) {
        const m = groupMembers[i] || {};
        list.push({
          first_name: (m.first_name || '').trim(),
          surname: (m.surname || '').trim(),
          phone_number: (m.phone_number || '').trim(),
          email: (m.email || leadForm.email || '').trim().toLowerCase(),
          college_name: (m.college_name || leadForm.college_name || '').trim(),
          city_of_college: (m.city_of_college || leadForm.city_of_college || '').trim(),
          state_of_college: (m.state_of_college || leadForm.state_of_college || '').trim(),
        });
      }
    }

    return list;
  };

  // Submit Booking to Backend
  const submitBookingToApi = async (paymentDetails = {}) => {
    const candidates = compileCandidates();

    const payload = {
      action: 'create-booking',
      registration_type: regType,
      candidates,
      promo_code: appliedPromo ? appliedPromo.code : null,
      discount_amount: totalDiscount,
      final_amount: finalPayable,
      razorpay_payment_id: paymentDetails.razorpay_payment_id || `desk_pay_${Date.now()}`,
      razorpay_order_id: paymentDetails.razorpay_order_id || `desk_ord_${Date.now()}`,
      portal_username: session?.username || 'booking_desk',
    };

    const res = await fetch('/api/portal-booking', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-portal-token': session?.token || '',
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Failed to complete portal booking.');
    }

    return data;
  };

  // Generate QR codes for success screen
  const generateQRsForTickets = async (tickets = []) => {
    const urls = {};
    for (const t of tickets) {
      if (t.qr_token) {
        try {
          urls[t.ticket_number] = await QRCode.toDataURL(t.qr_token, {
            width: 300,
            margin: 2,
            color: { dark: '#000000', light: '#ffffff' },
          });
        } catch (_) {}
      }
    }
    setQrCodeDataUrls(urls);
  };

  // Primary Checkout Trigger
  const handleStartBookingPayment = async () => {
    setBookingError(null);

    // Basic Validation
    if (!leadForm.first_name.trim() || !leadForm.surname.trim()) {
      setBookingError('Please enter Member 1 First Name and Surname.');
      return;
    }
    if (!/^[0-9]{10}$/.test(leadForm.phone_number.trim())) {
      setBookingError('Please enter a valid 10-digit phone number for Member 1.');
      return;
    }
    if (!leadForm.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leadForm.email.trim())) {
      setBookingError('Please enter a valid email address for pass delivery.');
      return;
    }
    if (!leadForm.college_name.trim()) {
      setBookingError('Please enter Member 1 College Name.');
      return;
    }

    if (regType === 'GROUP') {
      for (let i = 0; i < groupSize - 1; i++) {
        const m = groupMembers[i];
        if (!m?.first_name?.trim() || !m?.surname?.trim()) {
          setBookingError(`Please enter details for Member ${i + 2}.`);
          setActiveMemberTab(i + 1);
          return;
        }
        if (!/^[0-9]{10}$/.test(m?.phone_number?.trim() || '')) {
          setBookingError(`Please enter a valid 10-digit phone number for Member ${i + 2}.`);
          setActiveMemberTab(i + 1);
          return;
        }
        if (!m?.college_name?.trim()) {
          setBookingError(`Please enter college name for Member ${i + 2}.`);
          setActiveMemberTab(i + 1);
          return;
        }
      }
    }

    // 1. If ₹0 (100% Discount / Complimentary Pass)
    if (finalPayable === 0) {
      setBookingLoading(true);
      try {
        const result = await submitBookingToApi({
          razorpay_payment_id: `comp_${appliedPromo?.code || 'vip'}_${Date.now()}`,
          razorpay_order_id: `comp_ord_${Date.now()}`,
        });
        setCompletedBooking(result);
        generateQRsForTickets(result.tickets);
      } catch (err) {
        setBookingError(err.message);
      } finally {
        setBookingLoading(false);
      }
      return;
    }

    // 2. Launch Razorpay Gateway
    openRazorpayCheckout({
      amount: finalPayable,
      description: regType === 'GROUP'
        ? `Cerebrexia '26 — Portal Desk Group BR (${groupSize} Members)`
        : `Cerebrexia '26 — Portal Desk Single BR`,
      prefill: {
        name: `${leadForm.first_name} ${leadForm.surname}`,
        email: leadForm.email,
        contact: leadForm.phone_number,
      },
      notes: {
        type: 'basic_registration',
        source: 'booking_portal',
        booked_by: session?.username || 'booking_desk',
        promo_code: appliedPromo ? appliedPromo.code : '',
        group_size: String(totalDelegates),
      },
      onSuccess: async (rzpRes) => {
        setBookingLoading(true);
        try {
          const result = await submitBookingToApi(rzpRes);
          setCompletedBooking(result);
          generateQRsForTickets(result.tickets);
        } catch (err) {
          setBookingError(err.message);
        } finally {
          setBookingLoading(false);
        }
      },
      onDismiss: () => {
        setBookingError('Payment cancelled or dismissed.');
      },
      onFallbackPrompt: () => {
        setShowManualPay(true);
      },
    });
  };

  // Manual payment ID submission
  const handleManualPaymentSubmit = async () => {
    if (!manualPaymentId.trim()) {
      setBookingError('Please enter a valid Razorpay Payment ID (e.g. pay_...).');
      return;
    }
    setBookingLoading(true);
    setBookingError(null);
    try {
      const result = await submitBookingToApi({
        razorpay_payment_id: manualPaymentId.trim(),
        razorpay_order_id: `manual_ord_${Date.now()}`,
      });
      setCompletedBooking(result);
      generateQRsForTickets(result.tickets);
    } catch (err) {
      setBookingError(err.message);
    } finally {
      setBookingLoading(false);
    }
  };

  // Reset form for next booking
  const handleResetForNext = () => {
    setCompletedBooking(null);
    setQrCodeDataUrls({});
    setLeadForm({
      first_name: '',
      surname: '',
      phone_number: '',
      email: '',
      college_name: '',
      city_of_college: '',
      state_of_college: '',
    });
    setGroupMembers(
      Array.from({ length: 9 }, () => ({
        first_name: '',
        surname: '',
        phone_number: '',
        email: '',
        college_name: '',
        city_of_college: '',
        state_of_college: '',
      }))
    );
    setRegType('SINGLE');
    setGroupSize(2);
    setActiveMemberTab(0);
    setAppliedPromo(null);
    setPromoInput('');
    setManualPaymentId('');
    setShowManualPay(false);
    setBookingError(null);
  };

  // -------------------------------------------------------------
  // VIEW 1: LOGIN SCREEN (When operator is unauthenticated)
  // -------------------------------------------------------------
  if (!session) {
    return (
      <div
        style={{
          minHeight: '100vh',
          padding: '120px 20px 60px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          zIndex: 10,
        }}
      >
        <div
          style={{
            maxWidth: 440,
            width: '100%',
            background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
            border: '1px solid rgba(212, 175, 55, 0.35)',
            borderRadius: 24,
            padding: '36px 28px',
            boxShadow: '0 20px 60px rgba(0,0,0,0.8), 0 0 40px rgba(212, 175, 55, 0.1)',
            backdropFilter: 'blur(20px)',
            boxSizing: 'border-box',
            textAlign: 'center',
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              background: 'rgba(212, 175, 55, 0.12)',
              border: '1px solid rgba(212, 175, 55, 0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 18px',
              color: 'var(--crx-gold, #D4AF37)',
            }}
          >
            <Lock size={26} />
          </div>

          <h2
            className="crx-display"
            style={{
              fontSize: 'clamp(22px, 4vw, 28px)',
              color: '#fff',
              margin: '0 0 6px',
              letterSpacing: 1,
            }}
          >
            BOOKING PORTAL
          </h2>
          <p
            style={{
              fontSize: 12.5,
              color: 'var(--muted)',
              margin: '0 0 24px',
              lineHeight: 1.5,
            }}
          >
            Internal Desk Access for Booking Basic Registrations (BR).
            <br />
            Authorized credentials required.
          </p>

          {loginError && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: 'rgba(239, 68, 68, 0.15)',
                border: '1px solid rgba(239, 68, 68, 0.4)',
                borderRadius: 10,
                padding: '10px 14px',
                color: '#fca5a5',
                fontSize: 12,
                marginBottom: 18,
                textAlign: 'left',
              }}
            >
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ textAlign: 'left' }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', letterSpacing: 0.8, textTransform: 'uppercase', display: 'block', marginBottom: 6 }}>
                Portal ID / Username
              </label>
              <input
                type="text"
                placeholder="e.g. CerebrexiaAdmin"
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                style={{
                  width: '100%',
                  padding: '11px 14px',
                  borderRadius: 10,
                  background: 'rgba(0,0,0,0.6)',
                  border: '1px solid rgba(255,255,255,0.15)',
                  color: '#fff',
                  fontSize: 13,
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <div style={{ textAlign: 'left' }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', letterSpacing: 0.8, textTransform: 'uppercase', display: 'block', marginBottom: 6 }}>
                Password
              </label>
              <input
                type="password"
                placeholder="Enter password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                style={{
                  width: '100%',
                  padding: '11px 14px',
                  borderRadius: 10,
                  background: 'rgba(0,0,0,0.6)',
                  border: '1px solid rgba(255,255,255,0.15)',
                  color: '#fff',
                  fontSize: 13,
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </div>

            <button
              type="submit"
              disabled={loginLoading}
              className="crx-btn gold"
              style={{
                width: '100%',
                justifyContent: 'center',
                padding: '12px',
                fontSize: 13,
                fontWeight: 700,
                marginTop: 8,
              }}
            >
              {loginLoading ? 'AUTHENTICATING...' : 'ACCESS BOOKING DESK →'}
            </button>
          </form>

          <p style={{ marginTop: 20, fontSize: 11, color: 'rgba(255,255,255,0.3)' }}>
            Cerebrexia &apos;26 &bull; Indira Gandhi Institute of Medical Sciences
          </p>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // VIEW 2: BOOKING SUCCESS CONFIRMATION
  // -------------------------------------------------------------
  if (completedBooking) {
    const tickets = completedBooking.tickets || [];
    return (
      <div style={{ minHeight: '100vh', padding: '120px 20px 80px', maxWidth: 900, margin: '0 auto', position: 'relative', zIndex: 10 }}>
        <div
          style={{
            background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
            border: '1px solid rgba(34, 197, 94, 0.5)',
            borderRadius: 24,
            padding: '36px 28px',
            boxShadow: '0 20px 60px rgba(0,0,0,0.8), 0 0 40px rgba(34, 197, 94, 0.15)',
            textAlign: 'center',
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: '50%',
              background: 'rgba(34, 197, 94, 0.15)',
              border: '2px solid #22c55e',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
              color: '#22c55e',
            }}
          >
            <CheckCircle2 size={36} />
          </div>

          <h2 className="crx-display" style={{ fontSize: 'clamp(26px, 5vw, 36px)', color: '#fff', margin: '0 0 6px' }}>
            BOOKING CONFIRMED!
          </h2>
          <p style={{ fontSize: 14, color: '#86efac', margin: '0 0 16px', fontWeight: 600 }}>
            {completedBooking.message || 'Official Basic Registration passes generated successfully.'}
          </p>

          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              background: 'rgba(0,0,0,0.5)',
              border: '1px solid rgba(255,255,255,0.15)',
              borderRadius: 30,
              padding: '6px 18px',
              fontFamily: 'monospace',
              fontSize: 13,
              color: 'var(--crx-gold, #D4AF37)',
              marginBottom: 28,
            }}
          >
            <span>BOOKING REF: {completedBooking.booking_id}</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16, marginBottom: 32 }}>
            {tickets.map((t) => {
              const qrUrl = qrCodeDataUrls[t.ticket_number];
              const downloadQr = () => {
                if (!qrUrl) return;
                const a = document.createElement('a');
                a.href = qrUrl;
                a.download = `Cerebrexia26-Pass-${t.ticket_number}.png`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
              };

              return (
                <div
                  key={t.ticket_number}
                  style={{
                    background: 'rgba(0,0,0,0.5)',
                    border: '1px solid rgba(212, 175, 55, 0.3)',
                    borderRadius: 16,
                    padding: 16,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    textAlign: 'center',
                  }}
                >
                  <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)', background: 'rgba(212, 175, 55, 0.15)', padding: '2px 8px', borderRadius: 8, marginBottom: 8 }}>
                    {t.role || 'DELEGATE'}
                  </span>
                  <strong style={{ fontSize: 16, color: '#fff', marginBottom: 2 }}>{t.attendee_name}</strong>
                  <span style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>{t.attendee_college}</span>

                  <div style={{ background: '#fff', borderRadius: 10, padding: 8, marginBottom: 10 }}>
                    {qrUrl ? (
                      <img src={qrUrl} alt={t.ticket_number} style={{ width: 140, height: 140, display: 'block' }} />
                    ) : (
                      <div style={{ width: 140, height: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#666', fontSize: 11 }}>
                        QR Generated
                      </div>
                    )}
                  </div>

                  <span style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)', marginBottom: 10 }}>
                    {t.ticket_number}
                  </span>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#86efac', marginBottom: 12 }}>
                    <Mail size={12} />
                    <span>Sent to: {t.attendee_email}</span>
                  </div>

                  <button
                    type="button"
                    onClick={downloadQr}
                    className="crx-btn gold"
                    style={{ width: '100%', justifyContent: 'center', fontSize: 11, padding: '7px 12px' }}
                  >
                    <Download size={12} /> Save QR Image
                  </button>
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={handleResetForNext}
              className="crx-btn gold"
              style={{ padding: '12px 28px', fontSize: 13, fontWeight: 700 }}
            >
              + BOOK ANOTHER PASS
            </button>
            <button
              type="button"
              onClick={() => { setCompletedBooking(null); setActiveTab('history'); }}
              className="crx-btn"
              style={{ padding: '12px 24px', fontSize: 13 }}
            >
              VIEW ALL DESK BOOKINGS
            </button>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------
  // VIEW 3: MAIN OPERATOR PORTAL (New Booking & History)
  // -------------------------------------------------------------
  return (
    <div style={{ minHeight: '100vh', padding: '100px 20px 80px', maxWidth: 1000, margin: '0 auto', position: 'relative', zIndex: 10 }}>
      {/* Portal Top Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 16,
          background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.9) 0%, rgba(12, 4, 7, 0.95) 100%)',
          border: '1px solid rgba(212, 175, 55, 0.3)',
          borderRadius: 20,
          padding: '16px 24px',
          marginBottom: 24,
          boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 12,
              background: 'rgba(212, 175, 55, 0.15)',
              border: '1px solid rgba(212, 175, 55, 0.4)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--crx-gold, #D4AF37)',
            }}
          >
            <Ticket size={22} />
          </div>
          <div>
            <h1 className="crx-display" style={{ fontSize: 20, color: '#fff', margin: 0, letterSpacing: 1 }}>
              BOOKING PORTAL
            </h1>
            <span style={{ fontSize: 11, color: 'var(--muted)' }}>
              Operator: <strong style={{ color: 'var(--crx-gold, #D4AF37)' }}>{session.username}</strong> &bull; Multiple BRs / 1 Email Supported
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ display: 'flex', background: 'rgba(0,0,0,0.5)', borderRadius: 10, padding: 3, border: '1px solid rgba(255,255,255,0.1)' }}>
            <button
              type="button"
              onClick={() => setActiveTab('new')}
              style={{
                padding: '6px 14px',
                borderRadius: 8,
                border: 'none',
                background: activeTab === 'new' ? 'var(--crx-gold, #D4AF37)' : 'transparent',
                color: activeTab === 'new' ? '#070204' : '#fff',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              New Booking
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              style={{
                padding: '6px 14px',
                borderRadius: 8,
                border: 'none',
                background: activeTab === 'history' ? 'var(--crx-gold, #D4AF37)' : 'transparent',
                color: activeTab === 'history' ? '#070204' : '#fff',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              Bookings Log
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('verify')}
              style={{
                padding: '6px 14px',
                borderRadius: 8,
                border: 'none',
                background: activeTab === 'verify' ? 'var(--crx-gold, #D4AF37)' : 'transparent',
                color: activeTab === 'verify' ? '#070204' : '#fff',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <ShieldCheck size={14} /> Verify & Resend Pass
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('accommodation')}
              style={{
                padding: '6px 14px',
                borderRadius: 8,
                border: 'none',
                background: activeTab === 'accommodation' ? 'var(--crx-gold, #D4AF37)' : 'transparent',
                color: activeTab === 'accommodation' ? '#070204' : '#fff',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <Users size={14} /> Accommodation &amp; Audit
            </button>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              background: 'rgba(239, 68, 68, 0.15)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: '#fca5a5',
              padding: '7px 12px',
              borderRadius: 8,
              fontSize: 11,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <LogOut size={13} /> Logout
          </button>
        </div>
      </div>

      {/* ----------------- TAB: HISTORY ----------------- */}
      {activeTab === 'history' && (
        <div
          style={{
            background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
            border: '1px solid rgba(212, 175, 55, 0.25)',
            borderRadius: 20,
            padding: 24,
            boxShadow: '0 12px 40px rgba(0,0,0,0.6)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
            <h3 className="crx-display" style={{ fontSize: 18, color: '#fff', margin: 0 }}>
              DESK BOOKING HISTORY (RECENT 50)
            </h3>
            <button
              type="button"
              onClick={fetchHistory}
              disabled={historyLoading}
              className="crx-btn"
              style={{ padding: '6px 14px', fontSize: 11 }}
            >
              <RefreshCw size={12} className={historyLoading ? 'spin' : ''} /> Refresh
            </button>
          </div>

          {historyLoading ? (
            <p style={{ textAlign: 'center', color: 'var(--muted)', padding: '40px 0' }}>Loading booking records...</p>
          ) : historyList.length === 0 ? (
            <p style={{ textAlign: 'center', color: 'var(--muted)', padding: '40px 0' }}>No bookings made from this portal yet.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, textAlign: 'left' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid rgba(212, 175, 55, 0.3)', color: 'var(--crx-gold, #D4AF37)' }}>
                    <th style={{ padding: '10px 8px' }}>Ref / Date</th>
                    <th style={{ padding: '10px 8px' }}>Lead Delegate</th>
                    <th style={{ padding: '10px 8px' }}>Members</th>
                    <th style={{ padding: '10px 8px' }}>Amount</th>
                    <th style={{ padding: '10px 8px' }}>Promo Code</th>
                    <th style={{ padding: '10px 8px' }}>Payment ID</th>
                    <th style={{ padding: '10px 8px' }}>Tickets Issued</th>
                  </tr>
                </thead>
                <tbody>
                  {historyList.map((b) => (
                    <tr key={b.booking_id} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: '#fff' }}>
                        {b.booking_id}
                        <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                          {b.created_at ? new Date(b.created_at).toLocaleDateString('en-IN') : '-'}
                        </div>
                      </td>
                      <td style={{ padding: '10px 8px' }}>
                        <strong style={{ color: '#fff' }}>{b.lead_name}</strong>
                        <div style={{ fontSize: 10, color: 'var(--muted)' }}>{b.lead_email}</div>
                      </td>
                      <td style={{ padding: '10px 8px' }}>
                        <span style={{ background: 'rgba(212, 175, 55, 0.15)', color: 'var(--crx-gold, #D4AF37)', padding: '2px 8px', borderRadius: 6, fontWeight: 700 }}>
                          {b.group_size || 1} Person
                        </span>
                      </td>
                      <td style={{ padding: '10px 8px', fontWeight: 700, color: '#86efac' }}>
                        ₹{Number(b.final_amount || 0).toLocaleString('en-IN')}
                      </td>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: b.promo_code ? '#fcd34d' : 'var(--muted)' }}>
                        {b.promo_code || '-'}
                      </td>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontSize: 11, color: '#fff' }}>
                        {b.razorpay_payment_id || '-'}
                      </td>
                      <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontSize: 11, color: 'var(--crx-gold, #D4AF37)' }}>
                        {(b.ticket_numbers || []).join(', ') || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ----------------- TAB: VERIFY & RESEND PASS (FRAUD CHECK) ----------------- */}
      {activeTab === 'verify' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 24 }}>
          {/* Top Verification & Fraud Search Card */}
          <div
            style={{
              background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
              border: '1px solid rgba(212, 175, 55, 0.3)',
              borderRadius: 20,
              padding: 24,
              boxShadow: '0 12px 40px rgba(0,0,0,0.6)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
              <ShieldCheck size={22} color="var(--crx-gold, #D4AF37)" />
              <h2 className="crx-display" style={{ fontSize: 18, color: '#fff', margin: 0, letterSpacing: 1 }}>
                FRAUD VERIFICATION & PASS LOOKUP DESK
              </h2>
            </div>

            {/* Fraud Rule Alert Banner */}
            <div
              style={{
                background: 'rgba(212, 175, 55, 0.08)',
                border: '1px solid rgba(212, 175, 55, 0.3)',
                borderRadius: 14,
                padding: '14px 18px',
                marginBottom: 20,
                fontSize: 12,
                color: 'var(--cream)',
                lineHeight: 1.6,
              }}
            >
              <strong style={{ color: 'var(--crx-gold, #D4AF37)', display: 'block', marginBottom: 4, fontSize: 13 }}>
                🛡️ 3-SECOND FRAUD VERIFICATION PROTOCOL:
              </strong>
              <ol style={{ margin: '4px 0 0', paddingLeft: 18, color: 'rgba(255,255,255,0.85)' }}>
                <li>
                  <strong>Ask for the Razorpay Payment ID:</strong> Legitimate UPI/Card receipts always show a Payment ID starting with <code style={{ color: '#fcd34d', background: 'rgba(0,0,0,0.5)', padding: '1px 5px', borderRadius: 4 }}>pay_...</code> (or 12-digit UPI UTR / RRN).
                </li>
                <li>
                  <strong>Search Database Below:</strong> Enter their Payment ID or Email. If genuine, their official BR tickets and QR code appear instantly with a 1-click &quot;Resend Pass Email&quot; button.
                </li>
                <li>
                  <strong>If Not Found:</strong> Cross-check your <strong>Razorpay Dashboard</strong> (dashboard.razorpay.com). If status is NOT <span style={{ color: '#86efac', fontWeight: 700 }}>Captured</span>, the payment was never received or failed. If status IS <span style={{ color: '#86efac', fontWeight: 700 }}>Captured</span> (e.g. user internet timed out during redirect), click &quot;Issue Missing Pass&quot; to email them on the spot.
                </li>
              </ol>
            </div>

            {/* Search Input Bar */}
            <form onSubmit={handleSearchReconciliation} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ position: 'relative', flex: 1, minWidth: 280 }}>
                <Search
                  size={16}
                  style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'rgba(255,255,255,0.4)' }}
                />
                <input
                  type="text"
                  placeholder="Enter Razorpay Payment ID (pay_...), Email, Phone, Name, or Ticket #..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '12px 14px 12px 40px',
                    borderRadius: 10,
                    background: 'rgba(0,0,0,0.6)',
                    border: '1px solid rgba(212, 175, 55, 0.35)',
                    color: '#fff',
                    fontSize: 13,
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={searchLoading}
                className="crx-btn gold"
                style={{ padding: '0 24px', fontSize: 13, fontWeight: 700, minHeight: 44 }}
              >
                {searchLoading ? (
                  <>
                    <RefreshCw size={14} className="spin" /> SEARCHING...
                  </>
                ) : (
                  <>
                    <Search size={14} /> VERIFY / SEARCH
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  openMissingPassModal({
                    razorpay_payment_id: searchQuery.startsWith('pay_') ? searchQuery : '',
                    attendee_email: searchQuery.includes('@') ? searchQuery : '',
                  })
                }
                className="crx-btn"
                style={{ padding: '0 16px', fontSize: 12, minHeight: 44 }}
              >
                + Issue Missing Pass(es)
              </button>

              <button
                type="button"
                onClick={handleSyncAllReconciliations}
                disabled={syncLoading || recoverLoading}
                className="crx-btn"
                style={{ padding: '0 16px', fontSize: 12, minHeight: 44, color: '#86efac', borderColor: 'rgba(34, 197, 94, 0.4)' }}
                title="Sync all historical tickets into payment reconciliation table"
              >
                <RefreshCw size={12} className={syncLoading ? 'spin' : ''} />
                {syncLoading ? 'SYNCING...' : '🔄 Sync Database'}
              </button>

              <button
                type="button"
                onClick={handleRecoverFromRazorpay}
                disabled={syncLoading || recoverLoading}
                className="crx-btn"
                style={{ padding: '0 16px', fontSize: 12, minHeight: 44, color: '#fcd34d', borderColor: 'rgba(251, 191, 36, 0.45)' }}
                title="Check last 50 captured Razorpay BR payments (>= INR 700), create missing DB/BR passes, and email QR codes"
              >
                <RefreshCw size={12} className={recoverLoading ? 'spin' : ''} />
                {recoverLoading ? 'RECOVERING...' : '⚡ Recover Last 50 from Razorpay'}
              </button>
            </form>

            {syncMessage && (
              <div
                style={{
                  background: 'rgba(34, 197, 94, 0.15)',
                  border: '1px solid rgba(34, 197, 94, 0.35)',
                  borderRadius: 10,
                  padding: '10px 14px',
                  color: '#86efac',
                  fontSize: 12,
                  marginTop: 14,
                }}
              >
                ✓ {syncMessage}
              </div>
            )}

            {syncError && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  borderRadius: 10,
                  padding: '10px 14px',
                  color: '#fca5a5',
                  fontSize: 12,
                  marginTop: 14,
                }}
              >
                <AlertCircle size={15} style={{ flexShrink: 0 }} />
                <span>{syncError}</span>
              </div>
            )}

            {searchError && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid rgba(239, 68, 68, 0.35)',
                  borderRadius: 10,
                  padding: '10px 14px',
                  color: '#fca5a5',
                  fontSize: 12,
                  marginTop: 16,
                }}
              >
                <AlertCircle size={15} style={{ flexShrink: 0 }} />
                <span>{searchError}</span>
              </div>
            )}
          </div>

          {/* Search Results Display */}
          {searchResult && (
            <div>
              {searchResult.found ? (
                <div>
                  {/* Verified Header Badge */}
                  <div
                    style={{
                      background: 'rgba(34, 197, 94, 0.12)',
                      border: '1px solid rgba(34, 197, 94, 0.4)',
                      borderRadius: 16,
                      padding: '14px 20px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: 12,
                      marginBottom: 20,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <CheckCircle2 size={24} color="#22c55e" />
                      <div>
                        <strong style={{ color: '#86efac', fontSize: 15, display: 'block' }}>
                          GENUINE PAYMENT &amp; TICKETS VERIFIED IN DATABASE
                        </strong>
                        <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)' }}>
                          Query &quot;{searchResult.query}&quot; matched {searchResult.tickets?.length || 0} active ticket(s) and{' '}
                          {searchResult.reconciliations?.length || 0} payment transaction record(s).
                        </span>
                      </div>
                    </div>

                    <span
                      style={{
                        background: '#22c55e',
                        color: '#070204',
                        fontWeight: 800,
                        fontSize: 11,
                        padding: '4px 10px',
                        borderRadius: 20,
                        letterSpacing: 1,
                      }}
                    >
                      STATUS: PAID &amp; CONFIRMED
                    </span>
                  </div>

                  {/* Reconciliations Card (If matched) */}
                  {searchResult.reconciliations && searchResult.reconciliations.length > 0 && (
                    <div
                      style={{
                        background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
                        border: '1px solid rgba(212, 175, 55, 0.25)',
                        borderRadius: 16,
                        padding: 20,
                        marginBottom: 20,
                      }}
                    >
                      <h4 style={{ fontSize: 13, color: 'var(--crx-gold, #D4AF37)', margin: '0 0 12px', letterSpacing: 1 }}>
                        TRANSACTION DETAILS:
                      </h4>
                      {searchResult.reconciliations.map((rec) => (
                        <div
                          key={rec.id || rec.razorpay_payment_id}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                            gap: 12,
                            fontSize: 12,
                            background: 'rgba(0,0,0,0.4)',
                            padding: 12,
                            borderRadius: 10,
                            marginBottom: 8,
                          }}
                        >
                          <div>
                            <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>Payment ID:</span>
                            <strong style={{ color: '#fff', fontFamily: 'monospace' }}>{rec.razorpay_payment_id}</strong>
                          </div>
                          <div>
                            <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>Lead Name:</span>
                            <span style={{ color: '#fff' }}>{rec.lead_name}</span>
                          </div>
                          <div>
                            <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>Lead Email:</span>
                            <span style={{ color: '#fff' }}>{rec.lead_email}</span>
                          </div>
                          <div>
                            <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>Promo Code:</span>
                            <span style={{ color: rec.promo_code ? '#fcd34d' : 'var(--muted)', fontWeight: 700 }}>
                              {rec.promo_code || 'None'}
                            </span>
                          </div>
                          <div>
                            <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>Pass Count:</span>
                            <span style={{ color: 'var(--crx-gold, #D4AF37)', fontWeight: 700 }}>{rec.ticket_count} Pass(es)</span>
                          </div>
                          <div>
                            <span style={{ color: 'var(--muted)', display: 'block', fontSize: 11 }}>Date Paid:</span>
                            <span style={{ color: 'var(--cream)' }}>
                              {rec.created_at ? new Date(rec.created_at).toLocaleString('en-IN') : '-'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Grid of Matched Passes */}
                  {(() => {
                    const matchedTickets = searchResult.tickets || [];
                    const primaryPayId =
                      searchResult.reconciliations?.[0]?.razorpay_payment_id ||
                      matchedTickets.find((t) => t.metadata?.razorpay_payment_id || t.razorpay_payment_id)?.metadata?.razorpay_payment_id ||
                      matchedTickets.find((t) => t.razorpay_payment_id)?.razorpay_payment_id ||
                      (searchQuery.trim().startsWith('pay_') ? searchQuery.trim() : '');
                    const leadTicket = matchedTickets[0] || {};
                    const applyBulkEmailsToMatched = () => {
                      const emails = parseBulkEmailList(bulkAssignEmailsInput);
                      if (emails.length === 0) return;
                      const nextEditMap = { ...editEmailMap };
                      const nextShowMap = { ...showEditEmailMap };
                      matchedTickets.forEach((t, idx) => {
                        const target = emails[idx] || emails[emails.length - 1];
                        if (target) {
                          nextEditMap[t.ticket_number] = target;
                          nextShowMap[t.ticket_number] = true;
                        }
                      });
                      setEditEmailMap(nextEditMap);
                      setShowEditEmailMap(nextShowMap);
                    };

                    return (
                      <>
                        <div
                          style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 12,
                            marginBottom: 14,
                          }}
                        >
                          <h3 className="crx-display" style={{ fontSize: 16, color: '#fff', margin: 0, letterSpacing: 1 }}>
                            ISSUED BASIC REGISTRATION (BR) PASSES ({matchedTickets.length}):
                          </h3>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                            {primaryPayId && (
                              <button
                                type="button"
                                onClick={() =>
                                  openMissingPassModal({
                                    razorpay_payment_id: primaryPayId,
                                    attendee_name: leadTicket.attendee_name || '',
                                    attendee_email: leadTicket.attendee_email || '',
                                    attendee_phone: leadTicket.attendee_phone || '',
                                    attendee_college: leadTicket.attendee_college || leadTicket.college || '',
                                    allow_additional: matchedTickets.length > 0,
                                    pass_count: 1,
                                  })
                                }
                                className="crx-btn"
                                style={{
                                  padding: '8px 14px',
                                  fontSize: 11,
                                  fontWeight: 700,
                                  background: 'rgba(212, 175, 55, 0.14)',
                                  border: '1px solid rgba(212, 175, 55, 0.45)',
                                  color: 'var(--crx-gold, #D4AF37)',
                                }}
                              >
                                + ISSUE MORE PASSES FOR {primaryPayId}
                              </button>
                            )}
                            {matchedTickets.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextShow = {};
                                  const nextEdit = { ...editEmailMap };
                                  const allOpen = matchedTickets.every((t) => !!showEditEmailMap[t.ticket_number]);
                                  matchedTickets.forEach((t) => {
                                    nextShow[t.ticket_number] = !allOpen;
                                    if (!nextEdit[t.ticket_number] && t.attendee_email) {
                                      nextEdit[t.ticket_number] = t.attendee_email;
                                    }
                                  });
                                  setEditEmailMap(nextEdit);
                                  setShowEditEmailMap(nextShow);
                                  setShowBulkAssignBar((v) => !allOpen || !v);
                                }}
                                className="crx-btn"
                                style={{
                                  padding: '8px 14px',
                                  fontSize: 11,
                                  fontWeight: 700,
                                  background: 'rgba(255, 255, 255, 0.08)',
                                  border: '1px solid rgba(255, 255, 255, 0.25)',
                                  color: '#fff',
                                }}
                              >
                                ASSIGN DIFFERENT EMAILS
                              </button>
                            )}
                            {matchedTickets.length > 1 && (
                              <button
                                type="button"
                                disabled={bulkResendLoading}
                                onClick={() => handleResendAllPasses(primaryPayId, matchedTickets)}
                                className="crx-btn gold"
                                style={{ padding: '8px 16px', fontSize: 11, fontWeight: 700 }}
                              >
                                {bulkResendLoading
                                  ? 'SENDING ALL PASSES...'
                                  : `RESEND ALL (${matchedTickets.length}) PASSES`}
                              </button>
                            )}
                          </div>
                        </div>

                        {matchedTickets.length > 1 && showBulkAssignBar && (
                          <div
                            style={{
                              marginBottom: 16,
                              padding: 14,
                              borderRadius: 12,
                              background: 'rgba(212, 175, 55, 0.08)',
                              border: '1px solid rgba(212, 175, 55, 0.3)',
                            }}
                          >
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)', marginBottom: 6 }}>
                              ASSIGN DIFFERENT EMAIL IDs ACROSS ALL {matchedTickets.length} PASSES (THEN CLICK RESEND ALL)
                            </div>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                              <input
                                type="text"
                                value={bulkAssignEmailsInput}
                                onChange={(e) => setBulkAssignEmailsInput(e.target.value)}
                                placeholder="Paste comma/space-separated emails (e.g. user1@gmail.com, user2@gmail.com, ...)"
                                style={{
                                  flex: 1,
                                  minWidth: 240,
                                  padding: '8px 12px',
                                  borderRadius: 8,
                                  background: 'rgba(0,0,0,0.65)',
                                  border: '1px solid rgba(255,255,255,0.2)',
                                  color: '#fff',
                                  fontSize: 12,
                                  outline: 'none',
                                }}
                              />
                              <button
                                type="button"
                                onClick={applyBulkEmailsToMatched}
                                className="crx-btn"
                                style={{
                                  padding: '8px 14px',
                                  fontSize: 11,
                                  fontWeight: 700,
                                  background: 'rgba(212, 175, 55, 0.2)',
                                  border: '1px solid rgba(212, 175, 55, 0.45)',
                                  color: 'var(--crx-gold, #D4AF37)',
                                }}
                              >
                                FILL PASS CARDS →
                              </button>
                            </div>
                            <p style={{ margin: '6px 0 0', fontSize: 11, color: 'var(--muted)' }}>
                              You can also edit any card&apos;s Delivery Email box directly below, then click <strong>RESEND ALL ({matchedTickets.length}) PASSES</strong> to save the new emails and send each pass to its own email ID.
                            </p>
                          </div>
                        )}

                        {bulkResendStatus && (
                          <div
                            style={{
                              marginBottom: 16,
                              padding: '10px 14px',
                              borderRadius: 10,
                              fontSize: 12,
                              background: bulkResendStatus.success
                                ? 'rgba(34, 197, 94, 0.12)'
                                : 'rgba(239, 68, 68, 0.12)',
                              border: `1px solid ${
                                bulkResendStatus.success ? 'rgba(34, 197, 94, 0.35)' : 'rgba(239, 68, 68, 0.35)'
                              }`,
                              color: bulkResendStatus.success ? '#86efac' : '#fca5a5',
                            }}
                          >
                            {bulkResendStatus.message}
                          </div>
                        )}
                      </>
                    );
                  })()}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
                    {(searchResult.tickets || []).map((t) => {
                      const qrUrl = verifyQRs[t.ticket_number];
                      const isResending = !!resendingMap[t.ticket_number];
                      const resendStatus = resendStatusMap[t.ticket_number];
                      const isEditingEmail = !!showEditEmailMap[t.ticket_number];
                      const currentOverride = editEmailMap[t.ticket_number] ?? t.attendee_email ?? '';

                      const downloadQr = () => {
                        if (!qrUrl) return;
                        const a = document.createElement('a');
                        a.href = qrUrl;
                        a.download = `Cerebrexia26-Pass-${t.ticket_number}.png`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                      };

                      return (
                        <div
                          key={t.ticket_number}
                          style={{
                            background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
                            border: '1px solid rgba(212, 175, 55, 0.3)',
                            borderRadius: 16,
                            padding: 18,
                            display: 'flex',
                            flexDirection: 'column',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 700,
                                color: 'var(--crx-gold, #D4AF37)',
                                background: 'rgba(212, 175, 55, 0.15)',
                                padding: '2px 8px',
                                borderRadius: 8,
                              }}
                            >
                              {t.role || 'DELEGATE'}
                            </span>
                            <span style={{ fontSize: 11, fontFamily: 'monospace', color: '#86efac', fontWeight: 700 }}>
                              ✓ OFFICIAL BR
                            </span>
                          </div>

                          <strong style={{ fontSize: 16, color: '#fff', marginBottom: 2 }}>{t.attendee_name}</strong>
                          <span style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
                            {t.attendee_college || 'Cerebrexia Delegate'}
                          </span>

                          <div style={{ background: '#fff', borderRadius: 10, padding: 8, margin: '0 auto 12px', width: 140 }}>
                            {qrUrl ? (
                              <img src={qrUrl} alt={t.ticket_number} style={{ width: 140, height: 140, display: 'block' }} />
                            ) : (
                              <div style={{ width: 140, height: 140, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#666', fontSize: 11 }}>
                                QR Ready
                              </div>
                            )}
                          </div>

                          <div
                            style={{
                              background: 'rgba(0,0,0,0.5)',
                              border: '1px solid rgba(212, 175, 55, 0.25)',
                              borderRadius: 8,
                              padding: '8px 10px',
                              textAlign: 'center',
                              marginBottom: 12,
                            }}
                          >
                            <span style={{ fontSize: 10, color: 'var(--muted)', display: 'block' }}>OFFICIAL TICKET NUMBER</span>
                            <span style={{ fontFamily: 'monospace', fontSize: 14, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)' }}>
                              {t.ticket_number}
                            </span>
                          </div>

                          {/* Email Display & Edit */}
                          <div style={{ marginBottom: 12 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                              <span style={{ fontSize: 11, color: 'var(--muted)' }}>Delivery Email:</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setShowEditEmailMap((prev) => ({
                                    ...prev,
                                    [t.ticket_number]: !prev[t.ticket_number],
                                  }))
                                }
                                style={{ background: 'none', border: 'none', color: 'var(--crx-gold, #D4AF37)', fontSize: 11, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 3 }}
                              >
                                <Edit2 size={10} /> {isEditingEmail ? 'Close' : 'Change Email'}
                              </button>
                            </div>

                            {isEditingEmail ? (
                              <div style={{ display: 'flex', gap: 6 }}>
                                <input
                                  type="email"
                                  value={currentOverride}
                                  onChange={(e) =>
                                    setEditEmailMap((prev) => ({
                                      ...prev,
                                      [t.ticket_number]: e.target.value,
                                    }))
                                  }
                                  placeholder="Enter correct email"
                                  style={{
                                    flex: 1,
                                    padding: '6px 8px',
                                    borderRadius: 6,
                                    background: 'rgba(0,0,0,0.6)',
                                    border: '1px solid rgba(255,255,255,0.2)',
                                    color: '#fff',
                                    fontSize: 11,
                                    outline: 'none',
                                  }}
                                />
                              </div>
                            ) : (
                              <div style={{ fontSize: 12, color: '#fff', wordBreak: 'break-all', fontFamily: 'monospace' }}>
                                {t.attendee_email || 'No email on record'}
                              </div>
                            )}
                          </div>

                          {/* Resend Status Notification */}
                          {resendStatus && (
                            <div
                              style={{
                                padding: '6px 10px',
                                borderRadius: 6,
                                fontSize: 11,
                                marginBottom: 10,
                                background: resendStatus.success ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)',
                                border: `1px solid ${resendStatus.success ? 'rgba(34, 197, 94, 0.4)' : 'rgba(239, 68, 68, 0.4)'}`,
                                color: resendStatus.success ? '#86efac' : '#fca5a5',
                              }}
                            >
                              {resendStatus.message}
                            </div>
                          )}

                          {/* Action Buttons */}
                          <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                            <button
                              type="button"
                              onClick={() => handleResendPassEmail(t.ticket_number)}
                              disabled={isResending}
                              className="crx-btn gold"
                              style={{ flex: 1, justifyContent: 'center', fontSize: 11, padding: '8px 12px' }}
                            >
                              {isResending ? (
                                <>
                                  <RefreshCw size={11} className="spin" /> SENDING...
                                </>
                              ) : (
                                <>
                                  <Mail size={12} /> RESEND PASS EMAIL
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={downloadQr}
                              className="crx-btn"
                              style={{ padding: '8px 10px', fontSize: 11 }}
                              title="Download QR Image"
                            >
                              <Download size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* NOT FOUND VIEW (Fraud detection / Missing pass issue) */
                <div
                  style={{
                    background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
                    border: '1px solid rgba(239, 68, 68, 0.4)',
                    borderRadius: 20,
                    padding: 28,
                    textAlign: 'center',
                    boxShadow: '0 12px 40px rgba(0,0,0,0.6)',
                  }}
                >
                  <div
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: '50%',
                      background: 'rgba(239, 68, 68, 0.15)',
                      border: '2px solid #ef4444',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      margin: '0 auto 16px',
                      color: '#ef4444',
                    }}
                  >
                    <ShieldAlert size={30} />
                  </div>

                  <h3 className="crx-display" style={{ fontSize: 20, color: '#fca5a5', margin: '0 0 8px' }}>
                    NO TICKET OR PAYMENT FOUND FOR: &quot;{searchResult.query}&quot;
                  </h3>
                  <p style={{ fontSize: 13, color: 'var(--cream)', maxWidth: 640, margin: '0 auto 20px', lineHeight: 1.6 }}>
                    This reference ID or email does not exist in the Cerebrexia ticket database. Do not issue a pass without verifying
                    payment proof.
                  </p>

                  <div
                    style={{
                      background: 'rgba(0,0,0,0.5)',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: 12,
                      padding: 16,
                      maxWidth: 600,
                      margin: '0 auto 24px',
                      textAlign: 'left',
                      fontSize: 12,
                    }}
                  >
                    <strong style={{ color: 'var(--crx-gold, #D4AF37)', display: 'block', marginBottom: 6 }}>
                      HOW TO PROCEED:
                    </strong>
                    <ul style={{ margin: 0, paddingLeft: 18, color: 'rgba(255,255,255,0.8)', lineHeight: 1.6 }}>
                      <li>
                        <strong>Ask for the Razorpay Payment ID:</strong> Tell the attendee: &quot;Please share the Razorpay Payment ID starting with <code style={{ color: '#fcd34d' }}>pay_...</code> from your bank / UPI payment receipt.&quot;
                      </li>
                      <li>
                        <strong>Check your Razorpay Dashboard:</strong> Search the <code style={{ color: '#fcd34d' }}>pay_...</code> ID in <em>Razorpay Dashboard &rarr; Transactions &rarr; Payments</em>.
                      </li>
                      <li>
                        If status is <strong>NOT &apos;Captured&apos;</strong>: The claim is invalid or fake. <strong>Do NOT issue passes.</strong>
                      </li>
                      <li>
                        If status <strong>IS &apos;Captured&apos;</strong>: The payment went through, but their browser disconnected before ticket issuance. Click the button below to issue their pass instantly.
                      </li>
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      openMissingPassModal({
                        razorpay_payment_id: searchQuery.startsWith('pay_') ? searchQuery : '',
                        attendee_email: searchQuery.includes('@') ? searchQuery : '',
                      })
                    }
                    className="crx-btn gold"
                    style={{ padding: '12px 28px', fontSize: 13, fontWeight: 700 }}
                  >
                    + ISSUE MISSING PASS(ES) FOR VERIFIED PAYMENT
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Modal: Issue Missing Pass */}
          {showMissingModal && (
            <div
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                background: 'rgba(0,0,0,0.85)',
                backdropFilter: 'blur(8px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 9999,
                padding: 20,
              }}
            >
              <div
                style={{
                  maxWidth: 620,
                  maxHeight: '90vh',
                  overflowY: 'auto',
                  width: '100%',
                  background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.98) 0%, rgba(12, 4, 7, 1) 100%)',
                  border: '1px solid rgba(212, 175, 55, 0.4)',
                  borderRadius: 20,
                  padding: 28,
                  boxShadow: '0 25px 70px rgba(0,0,0,0.9)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <h3 className="crx-display" style={{ fontSize: 18, color: '#fff', margin: 0 }}>
                    ISSUE MISSING / ADDITIONAL BR PASSES
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowMissingModal(false)}
                    style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: 18, cursor: 'pointer' }}
                  >
                    &times;
                  </button>
                </div>

                <p style={{ fontSize: 12, color: 'var(--cream)', margin: '0 0 16px', lineHeight: 1.5 }}>
                  Only use this if you have <strong>confirmed in Razorpay Dashboard</strong> that this payment is{' '}
                  <strong style={{ color: '#86efac' }}>CAPTURED</strong>. Issue 1 or multiple official BR passes &amp; QR codes under this Razorpay Payment ID.
                </p>

                <form onSubmit={handleIssueMissingPass} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                        Razorpay Payment ID * (e.g. pay_QXXXXXXXXXXXXX)
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="pay_..."
                        value={missingForm.razorpay_payment_id}
                        onChange={(e) => setMissingForm({ ...missingForm, razorpay_payment_id: e.target.value })}
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: 8,
                          background: 'rgba(0,0,0,0.6)',
                          border: '1px solid rgba(255,255,255,0.15)',
                          color: '#fff',
                          fontSize: 12,
                          fontFamily: 'monospace',
                          outline: 'none',
                          boxSizing: 'border-box',
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                        Amount Paid (₹)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={missingForm.amount_paid}
                        onChange={(e) => setMissingForm({ ...missingForm, amount_paid: e.target.value })}
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: 8,
                          background: 'rgba(0,0,0,0.6)',
                          border: '1px solid rgba(255,255,255,0.15)',
                          color: '#fff',
                          fontSize: 12,
                          outline: 'none',
                          boxSizing: 'border-box',
                        }}
                      />
                    </div>
                  </div>

                  {/* Pass Count Selector */}
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: 'rgba(212, 175, 55, 0.08)',
                      border: '1px solid rgba(212, 175, 55, 0.25)',
                    }}
                  >
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)' }}>
                        HOW MANY PASSES TO ISSUE (1–50)? *
                      </label>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        {[1, 2, 3, 4, 5, 10].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => updateMissingPassCount(preset)}
                            style={{
                              padding: '4px 9px',
                              borderRadius: 6,
                              fontSize: 11,
                              fontWeight: 700,
                              cursor: 'pointer',
                              border:
                                Number(missingForm.pass_count) === preset
                                  ? '1px solid var(--crx-gold, #D4AF37)'
                                  : '1px solid rgba(255,255,255,0.18)',
                              background:
                                Number(missingForm.pass_count) === preset
                                  ? 'rgba(212, 175, 55, 0.25)'
                                  : 'rgba(0,0,0,0.5)',
                              color: Number(missingForm.pass_count) === preset ? 'var(--crx-gold, #D4AF37)' : '#fff',
                            }}
                          >
                            {preset}
                          </button>
                        ))}
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={missingForm.pass_count}
                          onChange={(e) => updateMissingPassCount(e.target.value)}
                          style={{
                            width: 62,
                            padding: '5px 8px',
                            borderRadius: 6,
                            background: 'rgba(0,0,0,0.7)',
                            border: '1px solid rgba(212, 175, 55, 0.45)',
                            color: '#fff',
                            fontSize: 12,
                            fontWeight: 700,
                            textAlign: 'center',
                            outline: 'none',
                          }}
                        />
                      </div>
                    </div>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        marginTop: 10,
                        fontSize: 11,
                        color: 'var(--cream)',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={!!missingForm.allow_additional}
                        onChange={(e) => setMissingForm({ ...missingForm, allow_additional: e.target.checked })}
                      />
                      <span>
                        Add as <strong>additional pass(es)</strong> even if this Payment ID already has issued pass(es)
                      </span>
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                        Lead Attendee Name *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Full Name"
                        value={missingForm.attendee_name}
                        onChange={(e) => setMissingForm({ ...missingForm, attendee_name: e.target.value })}
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: 8,
                          background: 'rgba(0,0,0,0.6)',
                          border: '1px solid rgba(255,255,255,0.15)',
                          color: '#fff',
                          fontSize: 12,
                          outline: 'none',
                          boxSizing: 'border-box',
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                        Lead Attendee Phone
                      </label>
                      <input
                        type="tel"
                        placeholder="10-digit Phone"
                        value={missingForm.attendee_phone}
                        onChange={(e) => setMissingForm({ ...missingForm, attendee_phone: e.target.value })}
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: 8,
                          background: 'rgba(0,0,0,0.6)',
                          border: '1px solid rgba(255,255,255,0.15)',
                          color: '#fff',
                          fontSize: 12,
                          outline: 'none',
                          boxSizing: 'border-box',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                      Lead Attendee Email * (QR pass will be delivered here)
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="attendee@gmail.com"
                      value={missingForm.attendee_email}
                      onChange={(e) => setMissingForm({ ...missingForm, attendee_email: e.target.value })}
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: 8,
                        background: 'rgba(0,0,0,0.6)',
                        border: '1px solid rgba(255,255,255,0.15)',
                        color: '#fff',
                        fontSize: 12,
                        outline: 'none',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                        College Name
                      </label>
                      <input
                        type="text"
                        placeholder="College Name"
                        value={missingForm.attendee_college}
                        onChange={(e) => setMissingForm({ ...missingForm, attendee_college: e.target.value })}
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: 8,
                          background: 'rgba(0,0,0,0.6)',
                          border: '1px solid rgba(255,255,255,0.15)',
                          color: '#fff',
                          fontSize: 12,
                          outline: 'none',
                          boxSizing: 'border-box',
                        }}
                      />
                    </div>
                    <div>
                      <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                        Promo Code (Optional)
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. FEST20"
                        value={missingForm.promo_code}
                        onChange={(e) => setMissingForm({ ...missingForm, promo_code: e.target.value.toUpperCase() })}
                        style={{
                          width: '100%',
                          padding: '9px 12px',
                          borderRadius: 8,
                          background: 'rgba(0,0,0,0.6)',
                          border: '1px solid rgba(255,255,255,0.15)',
                          color: '#fff',
                          fontSize: 12,
                          fontFamily: 'monospace',
                          outline: 'none',
                          boxSizing: 'border-box',
                        }}
                      />
                    </div>
                  </div>

                  {Number(missingForm.pass_count) > 1 && (
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        background: 'rgba(0,0,0,0.45)',
                        border: '1px solid rgba(212, 175, 55, 0.25)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)' }}>
                          RECIPIENT EMAILS &amp; DETAILS FOR {missingForm.pass_count} PASSES
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setMissingForm((prev) => ({
                              ...prev,
                              use_same_details: !prev.use_same_details,
                            }))
                          }
                          style={{
                            padding: '4px 10px',
                            borderRadius: 6,
                            fontSize: 10,
                            fontWeight: 700,
                            cursor: 'pointer',
                            background: 'rgba(212, 175, 55, 0.16)',
                            border: '1px solid rgba(212, 175, 55, 0.4)',
                            color: 'var(--crx-gold, #D4AF37)',
                          }}
                        >
                          {missingForm.use_same_details
                            ? 'ENTER SEPARATE EMAILS PER PASS'
                            : 'SEND ALL TO LEAD EMAIL ONLY'}
                        </button>
                      </div>

                      {missingForm.use_same_details ? (
                        <p style={{ margin: 0, fontSize: 11, color: 'var(--muted)' }}>
                          All {missingForm.pass_count} unique BR tickets &amp; QR codes will be issued to{' '}
                          <strong style={{ color: '#fff' }}>{missingForm.attendee_name || 'Lead Attendee'}</strong> and emailed to{' '}
                          <strong style={{ color: '#fff' }}>{missingForm.attendee_email || 'Lead Email'}</strong>.
                        </p>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {/* Quick Paste Multiple Emails Bar */}
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                            <input
                              type="text"
                              value={missingBulkEmails}
                              onChange={(e) => setMissingBulkEmails(e.target.value)}
                              placeholder="Quick paste emails (comma/space separated) e.g. a@gmail.com, b@gmail.com..."
                              style={{
                                flex: 1,
                                minWidth: 200,
                                padding: '6px 9px',
                                borderRadius: 6,
                                background: 'rgba(0,0,0,0.7)',
                                border: '1px solid rgba(255,255,255,0.18)',
                                color: '#fff',
                                fontSize: 11,
                                outline: 'none',
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const parsed = parseBulkEmailList(missingBulkEmails);
                                if (parsed.length === 0) return;
                                const count = Number(missingForm.pass_count) || 1;
                                setMissingForm((prev) => {
                                  const nextMembers = Array.from({ length: count }, (__, i) => ({
                                    name: prev.members?.[i]?.name || '',
                                    email: parsed[i] || prev.members?.[i]?.email || '',
                                    phone: prev.members?.[i]?.phone || '',
                                    college: prev.members?.[i]?.college || '',
                                  }));
                                  return {
                                    ...prev,
                                    attendee_email: prev.attendee_email || parsed[0] || '',
                                    members: nextMembers,
                                  };
                                });
                              }}
                              style={{
                                padding: '6px 10px',
                                borderRadius: 6,
                                fontSize: 10,
                                fontWeight: 700,
                                cursor: 'pointer',
                                background: 'rgba(212, 175, 55, 0.22)',
                                border: '1px solid rgba(212, 175, 55, 0.45)',
                                color: 'var(--crx-gold, #D4AF37)',
                              }}
                            >
                              APPLY EMAILS
                            </button>
                          </div>

                          <p style={{ margin: 0, fontSize: 10, color: 'var(--muted)' }}>
                            Enter a different <strong>Email ID</strong> for each pass below (leave any row blank to fall back to Lead Email).
                          </p>

                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 230, overflowY: 'auto' }}>
                            {Array.from({ length: Number(missingForm.pass_count) }, (_, idx) => {
                              const row = missingForm.members?.[idx] || {};
                              const updateRow = (field, val) => {
                                setMissingForm((prev) => {
                                  const nextMembers = Array.from({ length: Number(prev.pass_count) || 1 }, (__, i) => ({
                                    name: prev.members?.[i]?.name || '',
                                    email: prev.members?.[i]?.email || '',
                                    phone: prev.members?.[i]?.phone || '',
                                    college: prev.members?.[i]?.college || '',
                                  }));
                                  nextMembers[idx] = { ...nextMembers[idx], [field]: val };
                                  return { ...prev, members: nextMembers };
                                });
                              };
                              return (
                                <div
                                  key={idx}
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: '60px 1fr 1.2fr 105px',
                                    gap: 6,
                                    alignItems: 'center',
                                  }}
                                >
                                  <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)' }}>
                                    Pass #{idx + 1}
                                  </span>
                                  <input
                                    type="text"
                                    placeholder={missingForm.attendee_name || `Attendee ${idx + 1}`}
                                    value={row.name || ''}
                                    onChange={(e) => updateRow('name', e.target.value)}
                                    style={{
                                      padding: '6px 8px',
                                      borderRadius: 6,
                                      background: 'rgba(0,0,0,0.65)',
                                      border: '1px solid rgba(255,255,255,0.15)',
                                      color: '#fff',
                                      fontSize: 11,
                                      outline: 'none',
                                    }}
                                  />
                                  <input
                                    type="email"
                                    placeholder={`pass${idx + 1}@gmail.com (or Lead)`}
                                    value={row.email || ''}
                                    onChange={(e) => updateRow('email', e.target.value)}
                                    style={{
                                      padding: '6px 8px',
                                      borderRadius: 6,
                                      background: 'rgba(0,0,0,0.65)',
                                      border: '1px solid rgba(212, 175, 55, 0.35)',
                                      color: '#fff',
                                      fontSize: 11,
                                      outline: 'none',
                                    }}
                                  />
                                  <input
                                    type="tel"
                                    placeholder={missingForm.attendee_phone || 'Phone'}
                                    value={row.phone || ''}
                                    onChange={(e) => updateRow('phone', e.target.value)}
                                    style={{
                                      padding: '6px 8px',
                                      borderRadius: 6,
                                      background: 'rgba(0,0,0,0.65)',
                                      border: '1px solid rgba(255,255,255,0.15)',
                                      color: '#fff',
                                      fontSize: 11,
                                      outline: 'none',
                                    }}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {missingError && (
                    <div style={{ color: '#fca5a5', fontSize: 12, background: 'rgba(239, 68, 68, 0.15)', padding: '8px 12px', borderRadius: 6 }}>
                      {missingError}
                    </div>
                  )}

                  {missingMessage && (
                    <div style={{ color: '#86efac', fontSize: 12, background: 'rgba(34, 197, 94, 0.15)', padding: '8px 12px', borderRadius: 6 }}>
                      {missingMessage}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                    <button
                      type="button"
                      onClick={() => setShowMissingModal(false)}
                      className="crx-btn"
                      style={{ flex: 1, justifyContent: 'center', fontSize: 12 }}
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={missingLoading}
                      className="crx-btn gold"
                      style={{ flex: 2, justifyContent: 'center', fontSize: 12, fontWeight: 700 }}
                    >
                      {missingLoading
                        ? `ISSUING ${missingForm.pass_count} PASS(ES)...`
                        : Number(missingForm.pass_count) > 1
                          ? `GENERATE & EMAIL ${missingForm.pass_count} PASSES →`
                          : 'GENERATE & EMAIL PASS →'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ----------------- TAB: ACCOMMODATION ROSTER & BR AUDIT ----------------- */}
      {activeTab === 'accommodation' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          {/* Header & Controls */}
          <div
            style={{
              background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
              border: '1px solid rgba(212, 175, 55, 0.25)',
              borderRadius: 20,
              padding: 24,
              boxShadow: '0 12px 40px rgba(0,0,0,0.6)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
              <div>
                <h2 className="crx-display" style={{ fontSize: 18, color: '#fff', margin: 0 }}>
                  ACCOMMODATION ROSTER &amp; BR/TICKET AUDIT
                </h2>
                <p style={{ fontSize: 12, color: 'var(--muted)', margin: '4px 0 0' }}>
                  View all hostel residents (DB + missing Razorpay A/B payments) and audit whether BRs &amp; QR tickets match Razorpay.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={auditLoading || auditFixing}
                  onClick={() => handleRunAuditAndFix({ fix: false })}
                  className="crx-btn gold"
                  style={{ fontSize: 11.5, padding: '9px 14px', fontWeight: 700 }}
                >
                  <RefreshCw size={13} className={auditLoading ? 'spin' : ''} />
                  {auditLoading ? 'SCANNING RAZORPAY & DB...' : 'SCAN & MATCH RAZORPAY (A+B)'}
                </button>
                <button
                  type="button"
                  disabled={auditLoading || auditFixing}
                  onClick={() => handleRunAuditAndFix({ fix: true, fixScope: 'accommodations' })}
                  className="crx-btn"
                  style={{ fontSize: 11.5, padding: '9px 14px', fontWeight: 700, border: '1px solid rgba(34,197,94,0.45)', color: '#86efac' }}
                >
                  {auditFixing ? 'RECOVERING...' : 'RECOVER MISSING ACCOMMODATIONS'}
                </button>
                <button
                  type="button"
                  disabled={auditLoading || auditFixing}
                  onClick={() => handleRunAuditAndFix({ fix: true, fixScope: 'all' })}
                  className="crx-btn"
                  style={{ fontSize: 11.5, padding: '9px 14px', fontWeight: 700, border: '1px solid rgba(239,68,68,0.5)', color: '#fca5a5' }}
                >
                  {auditFixing ? 'FIXING...' : 'FIX ALL BR MISMATCHES & RECOVER'}
                </button>
              </div>
            </div>

            {auditError && (
              <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(239,68,68,0.14)', border: '1px solid rgba(239,68,68,0.4)', color: '#fca5a5', fontSize: 12, marginBottom: 14 }}>
                {auditError}
              </div>
            )}
            {auditMessage && (
              <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(34,197,94,0.14)', border: '1px solid rgba(34,197,94,0.4)', color: '#86efac', fontSize: 12, marginBottom: 14 }}>
                {auditMessage}
              </div>
            )}

            {/* Summary KPI Grid */}
            {(() => {
              const missingAccList = auditData?.mismatches?.missingAccommodations || [];
              const mergedRows = [
                ...missingAccList.map((m) => ({
                  booking_id: 'PENDING SYNC',
                  full_name: m.name || m.email || 'Razorpay Resident',
                  email: m.email || '',
                  phone: m.phone || '',
                  college: '',
                  gender: m.gender || 'BOYS',
                  selected_dates: m.description || '-',
                  amount_inr: m.amount_inr,
                  razorpay_payment_id: m.payment_id,
                  razorpay_order_id: m.order_id,
                  _missingFromDb: true,
                  _account: m.account,
                  created_at: m.created_at,
                })),
                ...accList,
              ];
              const boysCount = mergedRows.filter((r) => String(r.gender || '').toUpperCase() !== 'GIRLS').length;
              const girlsCount = mergedRows.filter((r) => String(r.gender || '').toUpperCase() === 'GIRLS').length;
              const s = auditData?.summary;

              return (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 18 }}>
                    <div style={{ background: 'rgba(0,0,0,0.45)', border: '1px solid rgba(212,175,55,0.25)', borderRadius: 12, padding: 14 }}>
                      <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>Total Accommodation Opted</span>
                      <div style={{ fontSize: 22, fontWeight: 800, color: '#fff', marginTop: 4 }}>{mergedRows.length}</div>
                      <span style={{ fontSize: 10.5, color: 'var(--crx-gold, #D4AF37)' }}>
                        Boys: {boysCount} · Girls: {girlsCount}
                      </span>
                    </div>
                    <div style={{ background: 'rgba(0,0,0,0.45)', border: '1px solid rgba(245,158,11,0.3)', borderRadius: 12, padding: 14 }}>
                      <span style={{ fontSize: 10, color: '#fde68a', textTransform: 'uppercase' }}>Missing From DB</span>
                      <div style={{ fontSize: 22, fontWeight: 800, color: missingAccList.length > 0 ? '#f59e0b' : '#22c55e', marginTop: 4 }}>
                        {s ? s.missingAccommodationCount : '?'}
                      </div>
                      <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>Click Scan &amp; Match</span>
                    </div>
                    <div style={{ background: 'rgba(0,0,0,0.45)', border: '1px solid rgba(34,197,94,0.25)', borderRadius: 12, padding: 14 }}>
                      <span style={{ fontSize: 10, color: '#86efac', textTransform: 'uppercase' }}>Valid Matched BRs</span>
                      <div style={{ fontSize: 22, fontWeight: 800, color: '#22c55e', marginTop: 4 }}>
                        {s ? s.matchedBrCount : '-'}
                      </div>
                      <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>
                        {s ? `Total BR tickets: ${s.totalBrTicketsInDb}` : 'Run Scan'}
                      </span>
                    </div>
                    <div style={{ background: 'rgba(0,0,0,0.45)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 12, padding: 14 }}>
                      <span style={{ fontSize: 10, color: '#fca5a5', textTransform: 'uppercase' }}>BR / Ticket Mismatches</span>
                      <div style={{ fontSize: 22, fontWeight: 800, color: '#f87171', marginTop: 4 }}>
                        {s ? (s.wronglyIssuedBrCount + s.missingBrCount + s.countMismatchBrCount) : '-'}
                      </div>
                      <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>
                        {s ? `Wrong: ${s.wronglyIssuedBrCount} · Missing: ${s.missingBrCount}` : 'Run Scan'}
                      </span>
                    </div>
                  </div>

                  {/* Mismatch Details (if scanned & any issues found) */}
                  {auditData && (
                    (auditData.mismatches?.wronglyIssuedBr?.length > 0 ||
                      auditData.mismatches?.missingBr?.length > 0 ||
                      auditData.mismatches?.countMismatchBr?.length > 0 ||
                      auditData.fixActions?.accommodationsFailed?.length > 0) && (
                      <div style={{ marginBottom: 18, padding: 14, borderRadius: 12, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)' }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: '#fca5a5', marginBottom: 8 }}>
                          DETECTED MISMATCHES &amp; RECOVERY DETAILS
                        </div>
                        {auditData.mismatches?.wronglyIssuedBr?.map((w) => (
                          <div key={w.payment_id} style={{ fontSize: 11.5, color: '#fff', marginBottom: 4 }}>
                            &bull; <strong style={{ color: '#f87171' }}>{w.reason}</strong>: <code>{w.payment_id}</code> (₹{w.amount_inr}, {w.email}) &rarr; Tickets: {w.tickets.map((t) => t.ticket_number).join(', ')}
                          </div>
                        ))}
                        {auditData.mismatches?.missingBr?.map((m) => (
                          <div key={m.payment_id} style={{ fontSize: 11.5, color: '#fff', marginBottom: 4 }}>
                            &bull; <strong style={{ color: '#fbbf24' }}>MISSING BR TICKET</strong>: <code>{m.payment_id}</code> (Acct {m.account}, ₹{m.amount_inr}, {m.email}, expected {m.expected_tickets})
                          </div>
                        ))}
                        {auditData.mismatches?.countMismatchBr?.map((c) => (
                          <div key={c.payment_id} style={{ fontSize: 11.5, color: '#fff', marginBottom: 4 }}>
                            &bull; <strong style={{ color: '#fde68a' }}>COUNT MISMATCH</strong>: <code>{c.payment_id}</code> ({c.email}) — Expected {c.expected_tickets}, Issued {c.issued_tickets} ({c.ticket_numbers.join(', ')})
                          </div>
                        ))}
                        {auditData.fixActions?.accommodationsFailed?.map((f) => (
                          <div key={f.payment_id} style={{ fontSize: 11.5, color: '#fca5a5', marginBottom: 4 }}>
                            &bull; <strong>Accomm link notice</strong>: <code>{f.payment_id}</code> ({f.email}) — {f.error}
                          </div>
                        ))}
                      </div>
                    )
                  )}

                  {/* Search & Filter Toolbar */}
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 14, alignItems: 'center' }}>
                    <input
                      type="text"
                      value={accSearch}
                      onChange={(e) => setAccSearch(e.target.value)}
                      placeholder="Filter residents by name, email, phone, college, payment ID..."
                      style={{ flex: 1, minWidth: 220, padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.18)', color: '#fff', fontSize: 12, outline: 'none' }}
                    />
                    {['ALL', 'BOYS', 'GIRLS'].map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setAccGenderFilter(g)}
                        style={{
                          padding: '8px 12px',
                          borderRadius: 8,
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                          background: accGenderFilter === g ? 'var(--crx-gold, #D4AF37)' : 'rgba(0,0,0,0.5)',
                          color: accGenderFilter === g ? '#070204' : '#fff',
                          border: '1px solid rgba(255,255,255,0.15)',
                        }}
                      >
                        {g}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const headers = ['Booking ID', 'Name', 'Email', 'Phone', 'College', 'Hostel', 'Dates', 'Amount INR', 'Payment ID', 'Status'];
                        const escapeCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
                        const rows = mergedRows.map((r) => [
                          r.booking_id,
                          r.full_name,
                          r.email,
                          r.phone,
                          r.college,
                          r.gender,
                          Array.isArray(r.selected_dates) ? r.selected_dates.join(' | ') : r.selected_dates,
                          r.amount_inr,
                          r.razorpay_payment_id,
                          r._missingFromDb ? 'UNSYNCED RAZORPAY' : (r.status || 'CONFIRMED'),
                        ]);
                        const csv = [headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\n');
                        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `Cerebrexia26-Accommodation-Roster-${new Date().toISOString().slice(0, 10)}.csv`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                      }}
                      className="crx-btn"
                      style={{ fontSize: 11, padding: '8px 12px' }}
                    >
                      <Download size={12} /> CSV
                    </button>
                  </div>

                  {/* Residents Table */}
                  {(() => {
                    const q = accSearch.trim().toLowerCase();
                    const filteredAcc = mergedRows.filter((r) => {
                      const g = String(r.gender || 'BOYS').toUpperCase();
                      if (accGenderFilter !== 'ALL' && g !== accGenderFilter) return false;
                      if (!q) return true;
                      return (
                        String(r.full_name || '').toLowerCase().includes(q) ||
                        String(r.email || '').toLowerCase().includes(q) ||
                        String(r.phone || '').toLowerCase().includes(q) ||
                        String(r.college || '').toLowerCase().includes(q) ||
                        String(r.booking_id || '').toLowerCase().includes(q) ||
                        String(r.razorpay_payment_id || '').toLowerCase().includes(q)
                      );
                    });

                    if (filteredAcc.length === 0) {
                      return (
                        <div style={{ padding: 30, textAlign: 'center', color: 'var(--muted)', fontSize: 13 }}>
                          {auditLoading ? 'Loading accommodation roster...' : 'No accommodation bookings match your filter.'}
                        </div>
                      );
                    }

                    return (
                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid rgba(212,175,55,0.25)', color: 'var(--crx-gold, #D4AF37)', textAlign: 'left' }}>
                              <th style={{ padding: '8px 10px' }}>Resident</th>
                              <th style={{ padding: '8px 10px' }}>Contact &amp; College</th>
                              <th style={{ padding: '8px 10px' }}>Stay</th>
                              <th style={{ padding: '8px 10px' }}>Dates</th>
                              <th style={{ padding: '8px 10px' }}>Paid</th>
                              <th style={{ padding: '8px 10px' }}>Payment Ref / Booking</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredAcc.map((r, idx) => (
                              <tr key={`${r.razorpay_payment_id || r.booking_id}_${idx}`} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                                <td style={{ padding: '10px', color: '#fff' }}>
                                  <div style={{ fontWeight: 700 }}>{r.full_name}</div>
                                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>{r.email}</div>
                                </td>
                                <td style={{ padding: '10px', color: 'var(--cream)' }}>
                                  <div>{r.phone || '-'}</div>
                                  <div style={{ fontSize: 11, color: 'var(--muted)' }}>{r.college || '-'}</div>
                                </td>
                                <td style={{ padding: '10px' }}>
                                  <span style={{ padding: '3px 8px', borderRadius: 6, fontSize: 10.5, fontWeight: 700, background: r.gender === 'GIRLS' ? 'rgba(244,114,182,0.15)' : 'rgba(96,165,250,0.15)', color: r.gender === 'GIRLS' ? '#f472b6' : '#60a5fa' }}>
                                    {r.gender === 'GIRLS' ? 'GIRLS' : 'BOYS'}
                                  </span>
                                </td>
                                <td style={{ padding: '10px', color: '#fff' }}>
                                  {Array.isArray(r.selected_dates) ? r.selected_dates.join(', ') : (r.selected_dates || '-')}
                                </td>
                                <td style={{ padding: '10px', color: '#86efac', fontWeight: 700 }}>
                                  ₹{r.amount_inr}
                                </td>
                                <td style={{ padding: '10px', fontFamily: 'monospace', fontSize: 11 }}>
                                  <div style={{ color: 'var(--crx-gold, #D4AF37)' }}>{r.booking_id}</div>
                                  <div style={{ color: r._missingFromDb ? '#fbbf24' : 'var(--muted)' }}>
                                    {r.razorpay_payment_id || '-'}
                                    {r._missingFromDb && ` (Missing DB · Acct ${r._account || '?'})`}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })()}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ----------------- TAB: NEW BOOKING ----------------- */}
      {activeTab === 'new' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 24 }}>
          {/* Booking Type Selector */}
          <div
            style={{
              background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
              border: '1px solid rgba(212, 175, 55, 0.25)',
              borderRadius: 20,
              padding: 24,
              boxShadow: '0 12px 40px rgba(0,0,0,0.6)',
            }}
          >
            <div style={{ display: 'flex', gap: 12, marginBottom: 20 }}>
              <button
                type="button"
                onClick={() => { setRegType('SINGLE'); setActiveMemberTab(0); }}
                style={{
                  flex: 1,
                  padding: '14px 18px',
                  borderRadius: 14,
                  border: regType === 'SINGLE' ? '2px solid var(--crx-gold, #D4AF37)' : '1px solid rgba(255,255,255,0.1)',
                  background: regType === 'SINGLE' ? 'rgba(212, 175, 55, 0.15)' : 'rgba(0,0,0,0.5)',
                  color: '#fff',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <User size={18} color="var(--crx-gold, #D4AF37)" />
                  <strong style={{ fontSize: 14 }}>Single Candidate</strong>
                </div>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>1 Person Basic Registration (₹2,000)</span>
              </button>

              <button
                type="button"
                onClick={() => { setRegType('GROUP'); setActiveMemberTab(0); }}
                style={{
                  flex: 1,
                  padding: '14px 18px',
                  borderRadius: 14,
                  border: regType === 'GROUP' ? '2px solid var(--crx-gold, #D4AF37)' : '1px solid rgba(255,255,255,0.1)',
                  background: regType === 'GROUP' ? 'rgba(212, 175, 55, 0.15)' : 'rgba(0,0,0,0.5)',
                  color: '#fff',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <Users size={18} color="var(--crx-gold, #D4AF37)" />
                  <strong style={{ fontSize: 14 }}>Group / Delegation</strong>
                </div>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>2 to 50 Candidates (Group Offers Apply)</span>
              </button>
            </div>

            {/* If Group, Group Size Control */}
            {regType === 'GROUP' && (
              <div
                style={{
                  background: 'rgba(0,0,0,0.4)',
                  border: '1px solid rgba(212, 175, 55, 0.2)',
                  borderRadius: 14,
                  padding: 16,
                  marginBottom: 20,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 12,
                }}
              >
                <div>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)', display: 'block', textTransform: 'uppercase' }}>
                    Total Group Size
                  </span>
                  <span style={{ fontSize: 13, color: '#fff' }}>
                    {groupSize} Members &bull; Pay for {groupOffer.payable} {groupOffer.free > 0 && <span style={{ color: '#86efac' }}>({groupOffer.free} FREE)</span>}
                  </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setGroupSize((prev) => Math.max(2, prev - 1))}
                    disabled={groupSize <= 2}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      background: 'rgba(255,255,255,0.1)',
                      border: 'none',
                      color: '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Minus size={16} />
                  </button>

                  <select
                    value={groupSize}
                    onChange={(e) => setGroupSize(Number(e.target.value))}
                    style={{
                      padding: '7px 12px',
                      borderRadius: 8,
                      background: 'rgba(0,0,0,0.8)',
                      border: '1px solid rgba(212, 175, 55, 0.4)',
                      color: '#fff',
                      fontSize: 14,
                      fontWeight: 700,
                      outline: 'none',
                    }}
                  >
                    {Array.from({ length: 49 }, (_, i) => i + 2).map((n) => (
                      <option key={n} value={n}>
                        {n} People
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => setGroupSize((prev) => Math.min(50, prev + 1))}
                    disabled={groupSize >= 50}
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 8,
                      background: 'rgba(255,255,255,0.1)',
                      border: 'none',
                      color: '#fff',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </div>
            )}

            {/* Candidate Member Tabs (If Group) */}
            {regType === 'GROUP' && (
              <div style={{ marginBottom: 20 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 10 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--cream)', textTransform: 'uppercase' }}>
                    Fill Candidate Details
                  </span>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => setShowQuickGroupEmails((v) => !v)}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#86efac',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        textDecoration: 'underline',
                      }}
                    >
                      {showQuickGroupEmails ? 'Hide All Member Emails' : 'Set All Member Emails'}
                    </button>
                    <button
                      type="button"
                      onClick={applyLeadCollegeToAll}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--crx-gold, #D4AF37)',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        textDecoration: 'underline',
                      }}
                    >
                      Copy Lead College to All Members &rarr;
                    </button>
                  </div>
                </div>

                {showQuickGroupEmails && (
                  <div
                    style={{
                      marginBottom: 14,
                      padding: 12,
                      borderRadius: 12,
                      background: 'rgba(212, 175, 55, 0.06)',
                      border: '1px solid rgba(212, 175, 55, 0.25)',
                    }}
                  >
                    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)', marginBottom: 8 }}>
                      DELIVERY EMAIL IDs FOR ALL {groupSize} GROUP PASSES
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                      <input
                        type="text"
                        value={groupBulkEmailsInput}
                        onChange={(e) => setGroupBulkEmailsInput(e.target.value)}
                        placeholder="Quick paste emails (comma/space separated) e.g. m1@gmail.com, m2@gmail.com..."
                        style={{
                          flex: 1,
                          minWidth: 220,
                          padding: '6px 10px',
                          borderRadius: 6,
                          background: 'rgba(0,0,0,0.65)',
                          border: '1px solid rgba(255,255,255,0.18)',
                          color: '#fff',
                          fontSize: 11,
                          outline: 'none',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const parsed = parseBulkEmailList(groupBulkEmailsInput);
                          if (parsed.length === 0) return;
                          if (parsed[0]) {
                            setLeadForm((prev) => ({ ...prev, email: parsed[0] }));
                          }
                          const emptyMember = () => ({
                            first_name: '',
                            surname: '',
                            phone_number: '',
                            email: '',
                            college_name: '',
                            city_of_college: '',
                            state_of_college: '',
                          });
                          setGroupMembers((prev) => {
                            const targetLen = Math.max(prev.length, groupSize - 1, parsed.length - 1);
                            return Array.from({ length: targetLen }, (_, idx) => ({
                              ...(prev[idx] || emptyMember()),
                              email: parsed[idx + 1] || prev[idx]?.email || '',
                            }));
                          });
                        }}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 6,
                          background: 'rgba(212, 175, 55, 0.2)',
                          border: '1px solid rgba(212, 175, 55, 0.45)',
                          color: 'var(--crx-gold, #D4AF37)',
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        APPLY EMAILS
                      </button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, maxHeight: 190, overflowY: 'auto' }}>
                      {Array.from({ length: groupSize }).map((_, idx) => {
                        const isM1 = idx === 0;
                        const val = isM1 ? leadForm.email : groupMembers[idx - 1]?.email || '';
                        const nameLabel = isM1
                          ? `${leadForm.first_name || 'Member 1'} (Lead)`
                          : `${groupMembers[idx - 1]?.first_name || `Member ${idx + 1}`}`;
                        return (
                          <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontSize: 10, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)', minWidth: 68, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              M{idx + 1}: {nameLabel}
                            </span>
                            <input
                              type="email"
                              placeholder={isM1 ? 'lead@gmail.com' : `member${idx + 1}@gmail.com`}
                              value={val}
                              onChange={(e) => {
                                const nextEmail = e.target.value;
                                if (isM1) {
                                  setLeadForm((prev) => ({ ...prev, email: nextEmail }));
                                } else {
                                  setGroupMembers((prev) => {
                                    const copy = [...prev];
                                    copy[idx - 1] = { ...copy[idx - 1], email: nextEmail };
                                    return copy;
                                  });
                                }
                              }}
                              style={{
                                flex: 1,
                                padding: '6px 8px',
                                borderRadius: 6,
                                background: 'rgba(0,0,0,0.6)',
                                border: '1px solid rgba(255,255,255,0.18)',
                                color: '#fff',
                                fontSize: 11,
                                outline: 'none',
                              }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 6 }}>
                  {Array.from({ length: groupSize }).map((_, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setActiveMemberTab(idx)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 8,
                        border: activeMemberTab === idx ? '1px solid var(--crx-gold, #D4AF37)' : '1px solid rgba(255,255,255,0.1)',
                        background: activeMemberTab === idx ? 'rgba(212, 175, 55, 0.2)' : 'rgba(0,0,0,0.5)',
                        color: activeMemberTab === idx ? '#fff' : 'var(--muted)',
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {idx === 0 ? 'M1 (Lead)' : `M${idx + 1}`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Form Fields: Active Candidate */}
            {activeMemberTab === 0 ? (
              // MEMBER 1 (LEAD)
              <div style={{ background: 'rgba(0,0,0,0.3)', padding: 18, borderRadius: 14, border: '1px solid rgba(255,255,255,0.08)' }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)', display: 'block', marginBottom: 12, textTransform: 'uppercase' }}>
                  {regType === 'GROUP' ? 'Member 1 (Primary / Lead Delegate Details)' : 'Candidate Details'}
                </span>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginBottom: 14 }}>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>First Name *</label>
                    <input
                      type="text"
                      placeholder="e.g. Rahul"
                      value={leadForm.first_name}
                      onChange={(e) => setLeadForm({ ...leadForm, first_name: e.target.value })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>Surname *</label>
                    <input
                      type="text"
                      placeholder="e.g. Kumar"
                      value={leadForm.surname}
                      onChange={(e) => setLeadForm({ ...leadForm, surname: e.target.value })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>Phone Number (10 Digits) *</label>
                    <input
                      type="tel"
                      placeholder="e.g. 9876543210"
                      value={leadForm.phone_number}
                      onChange={(e) => setLeadForm({ ...leadForm, phone_number: e.target.value })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    />
                  </div>

                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                      Email Address (QR Pass Delivery) *
                    </label>
                    <input
                      type="email"
                      placeholder="e.g. candidate@gmail.com"
                      value={leadForm.email}
                      onChange={(e) => setLeadForm({ ...leadForm, email: e.target.value })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    />
                    <span style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2, display: 'block' }}>
                      Can be the coordinator&apos;s or candidate&apos;s email. Multiple passes can share this email.
                    </span>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>College Name *</label>
                    <input
                      type="text"
                      placeholder="e.g. IGIMS Patna"
                      value={leadForm.college_name}
                      onChange={(e) => setLeadForm({ ...leadForm, college_name: e.target.value })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>City of College</label>
                    <input
                      type="text"
                      placeholder="e.g. Patna"
                      value={leadForm.city_of_college}
                      onChange={(e) => setLeadForm({ ...leadForm, city_of_college: e.target.value })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>State of College</label>
                    <input
                      type="text"
                      placeholder="e.g. Bihar"
                      value={leadForm.state_of_college}
                      onChange={(e) => setLeadForm({ ...leadForm, state_of_college: e.target.value })}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                    />
                  </div>
                </div>
              </div>
            ) : (
              // SUBSEQUENT MEMBERS
              (() => {
                const memberIndex = activeMemberTab - 1;
                const m = groupMembers[memberIndex] || {};
                const updateMember = (field, val) => {
                  setGroupMembers((prev) => {
                    const copy = [...prev];
                    copy[memberIndex] = { ...copy[memberIndex], [field]: val };
                    return copy;
                  });
                };

                return (
                  <div style={{ background: 'rgba(0,0,0,0.3)', padding: 18, borderRadius: 14, border: '1px solid rgba(255,255,255,0.08)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--crx-gold, #D4AF37)', textTransform: 'uppercase' }}>
                        Member {activeMemberTab + 1} Details
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          updateMember('college_name', leadForm.college_name);
                          updateMember('city_of_college', leadForm.city_of_college);
                          updateMember('state_of_college', leadForm.state_of_college);
                        }}
                        style={{ background: 'none', border: 'none', color: '#86efac', fontSize: 11, cursor: 'pointer', fontWeight: 600 }}
                      >
                        Copy Lead College Details
                      </button>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14, marginBottom: 14 }}>
                      <div>
                        <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>First Name *</label>
                        <input
                          type="text"
                          placeholder="e.g. Priya"
                          value={m.first_name || ''}
                          onChange={(e) => updateMember('first_name', e.target.value)}
                          style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                        />
                      </div>

                      <div>
                        <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>Surname *</label>
                        <input
                          type="text"
                          placeholder="e.g. Singh"
                          value={m.surname || ''}
                          onChange={(e) => updateMember('surname', e.target.value)}
                          style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                        />
                      </div>

                      <div>
                        <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>Phone Number *</label>
                        <input
                          type="tel"
                          placeholder="e.g. 9876543210"
                          value={m.phone_number || ''}
                          onChange={(e) => updateMember('phone_number', e.target.value)}
                          style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                        />
                      </div>

                      <div>
                        <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>Email (QR Pass Delivery)</label>
                        <input
                          type="email"
                          placeholder={leadForm.email || 'candidate@gmail.com'}
                          value={m.email || ''}
                          onChange={(e) => updateMember('email', e.target.value)}
                          style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                        />
                        <span style={{ fontSize: 10, color: 'var(--muted)', marginTop: 2, display: 'block' }}>
                          Leave blank to send to Lead&apos;s email ({leadForm.email || 'Lead Email'})
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                      <div>
                        <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>College Name *</label>
                        <input
                          type="text"
                          placeholder={leadForm.college_name || 'College Name'}
                          value={m.college_name || ''}
                          onChange={(e) => updateMember('college_name', e.target.value)}
                          style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>City of College</label>
                        <input
                          type="text"
                          placeholder={leadForm.city_of_college || 'City'}
                          value={m.city_of_college || ''}
                          onChange={(e) => updateMember('city_of_college', e.target.value)}
                          style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>State of College</label>
                        <input
                          type="text"
                          placeholder={leadForm.state_of_college || 'State'}
                          value={m.state_of_college || ''}
                          onChange={(e) => updateMember('state_of_college', e.target.value)}
                          style={{ width: '100%', padding: '9px 12px', borderRadius: 8, background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })()
            )}
          </div>

          {/* Pricing & Promo Code Card */}
          <div
            style={{
              background: 'linear-gradient(145deg, rgba(24, 7, 13, 0.95) 0%, rgba(12, 4, 7, 0.98) 100%)',
              border: '1px solid rgba(212, 175, 55, 0.25)',
              borderRadius: 20,
              padding: 24,
              boxShadow: '0 12px 40px rgba(0,0,0,0.6)',
            }}
          >
            <h3 className="crx-display" style={{ fontSize: 18, color: '#fff', margin: '0 0 16px' }}>
              PAYMENT & PROMO CODES
            </h3>

            {/* Promo Code Box */}
            <div style={{ marginBottom: 20 }}>
              {appliedPromo ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: 'rgba(34, 197, 94, 0.1)',
                    border: '1px solid rgba(34, 197, 94, 0.35)',
                    borderRadius: 10,
                    padding: '10px 14px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckCircle2 size={16} color="#22c55e" />
                    <div>
                      <span style={{ fontSize: 13, fontWeight: 700, color: '#fff' }}>{appliedPromo.code}</span>
                      <span style={{ fontSize: 11, color: '#86efac', marginLeft: 8 }}>
                        ({appliedPromo.value}% OFF &bull; -₹{Number(validCouponDiscount || 0).toLocaleString('en-IN')})
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleRemovePromo}
                    style={{ background: 'none', border: 'none', color: '#fca5a5', fontSize: 11, cursor: 'pointer', fontWeight: 700 }}
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8 }}>
                  <div style={{ position: 'relative', flex: 1 }}>
                    <Tag size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'rgba(255,255,255,0.4)' }} />
                    <input
                      type="text"
                      placeholder="ENTER PROMO / COUPON CODE"
                      value={promoInput}
                      onChange={(e) => { setPromoInput(e.target.value.toUpperCase()); setPromoError(null); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleApplyPromo(e); }}
                      style={{
                        width: '100%',
                        padding: '10px 12px 10px 34px',
                        borderRadius: 10,
                        background: 'rgba(0,0,0,0.6)',
                        border: '1px solid rgba(255,255,255,0.15)',
                        color: '#fff',
                        fontSize: 12,
                        fontFamily: 'monospace',
                        textTransform: 'uppercase',
                        outline: 'none',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleApplyPromo}
                    disabled={promoLoading || !promoInput.trim()}
                    className="crx-btn"
                    style={{ padding: '0 18px', fontSize: 11, fontWeight: 700 }}
                  >
                    {promoLoading ? '...' : 'APPLY'}
                  </button>
                </div>
              )}

              {promoError && <p style={{ margin: '6px 0 0', fontSize: 11, color: '#f87171' }}>{promoError}</p>}
              {promoMessage && !promoError && <p style={{ margin: '6px 0 0', fontSize: 11, color: '#34d399' }}>{promoMessage}</p>}
            </div>

            {/* Price Breakdown */}
            <div
              style={{
                background: 'rgba(0,0,0,0.5)',
                border: '1px solid rgba(255,255,255,0.08)',
                borderRadius: 12,
                padding: '14px 18px',
                marginBottom: 20,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: 'var(--muted)', marginBottom: 8 }}>
                <span>Subtotal ({totalDelegates} Person @ ₹2,000/person):</span>
                <span>₹{(totalDelegates * 2000).toLocaleString('en-IN')}</span>
              </div>

              {groupDiscount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: '#86efac', marginBottom: 8 }}>
                  <span>Group Tier Offer Discount:</span>
                  <span>-₹{Number(groupDiscount || 0).toLocaleString('en-IN')}</span>
                </div>
              )}

              {validCouponDiscount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: '#86efac', marginBottom: 8 }}>
                  <span>Promo Discount ({appliedPromo?.code}):</span>
                  <span>-₹{Number(validCouponDiscount || 0).toLocaleString('en-IN')}</span>
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  borderTop: '1px solid rgba(255,255,255,0.1)',
                  paddingTop: 10,
                  marginTop: 6,
                }}
              >
                <span style={{ fontSize: 14, fontWeight: 700, color: '#fff' }}>Final Payable Amount:</span>
                <span style={{ fontSize: 24, fontWeight: 800, color: finalPayable === 0 ? '#22c55e' : 'var(--crx-gold, #D4AF37)' }}>
                  {finalPayable === 0 ? 'FREE / ₹0' : `₹${Number(finalPayable || 0).toLocaleString('en-IN')}`}
                </span>
              </div>
            </div>

            {bookingError && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  background: 'rgba(239, 68, 68, 0.15)',
                  border: '1px solid rgba(239, 68, 68, 0.4)',
                  borderRadius: 10,
                  padding: '10px 14px',
                  color: '#fca5a5',
                  fontSize: 12,
                  marginBottom: 16,
                }}
              >
                <AlertCircle size={15} style={{ flexShrink: 0 }} />
                <span>{bookingError}</span>
              </div>
            )}

            {/* Launch Buttons */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <button
                type="button"
                onClick={handleStartBookingPayment}
                disabled={bookingLoading}
                className="crx-btn gold"
                style={{
                  width: '100%',
                  justifyContent: 'center',
                  padding: '14px',
                  fontSize: 13.5,
                  fontWeight: 700,
                }}
              >
                {bookingLoading
                  ? 'PROCESSING BOOKING...'
                  : finalPayable === 0
                  ? `ISSUE ${totalDelegates} FREE BR PASS(ES) (₹0)`
                  : `PAY ₹${Number(finalPayable || 0).toLocaleString('en-IN')} VIA RAZORPAY GATEWAY`}
              </button>

              <div style={{ textAlign: 'center', marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setShowManualPay(!showManualPay)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--muted)',
                    fontSize: 11.5,
                    cursor: 'pointer',
                    textDecoration: 'underline',
                  }}
                >
                  {showManualPay ? 'Hide Manual Payment ID Input' : 'Paid via Direct UPI / Cash at Desk? Enter Payment ID'}
                </button>
              </div>

              {/* Manual Payment ID Input Box */}
              {showManualPay && (
                <div
                  style={{
                    background: 'rgba(0,0,0,0.4)',
                    border: '1px solid rgba(212, 175, 55, 0.25)',
                    borderRadius: 12,
                    padding: 14,
                    marginTop: 8,
                  }}
                >
                  <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--cream)', display: 'block', marginBottom: 4 }}>
                    Enter Razorpay Payment ID / Desk Receipt ID
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="text"
                      placeholder="e.g. pay_QXXXXXXXXXXXXX"
                      value={manualPaymentId}
                      onChange={(e) => setManualPaymentId(e.target.value)}
                      style={{
                        flex: 1,
                        padding: '9px 12px',
                        borderRadius: 8,
                        background: 'rgba(0,0,0,0.6)',
                        border: '1px solid rgba(255,255,255,0.15)',
                        color: '#fff',
                        fontSize: 12,
                        outline: 'none',
                        boxSizing: 'border-box',
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleManualPaymentSubmit}
                      disabled={bookingLoading}
                      className="crx-btn"
                      style={{ padding: '0 16px', fontSize: 11, fontWeight: 700 }}
                    >
                      CONFIRM
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
