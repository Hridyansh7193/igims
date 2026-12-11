import React, { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Lock,
  User,
  Key,
  Mail,
  Phone,
  Building2,
  PlusCircle,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  LogOut,
  ArrowRight,
  Send,
  Search,
  Eye,
  EyeOff,
  QrCode,
  FileText,
} from 'lucide-react';

const MANUAL_SESSION_KEY = 'crx_manual_booking_session';

function loadStoredSession() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(MANUAL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.token) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function emptyAttendee() {
  return { name: '', email: '', phone: '', college: '' };
}

export default function ManualBookingPage({ setPage }) {
  const [session, setSession] = useState(loadStoredSession);
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState(null);

  // Manual BR Issuance Form State
  const [attendees, setAttendees] = useState([emptyAttendee()]);
  const [notes, setNotes] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [formError, setFormError] = useState(null);
  const [formSuccess, setFormSuccess] = useState(null);
  const [lastIssued, setLastIssued] = useState([]);

  // Issued Records State
  const [bookings, setBookings] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [resendingId, setResendingId] = useState(null);
  const [editingEmailId, setEditingEmailId] = useState(null);
  const [editingEmailValue, setEditingEmailValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [rowStatusMsg, setRowStatusMsg] = useState(null);

  const handleAuthExpired = useCallback((msg) => {
    localStorage.removeItem(MANUAL_SESSION_KEY);
    setSession(null);
    setLoginError(msg || 'Session expired. Please sign in again.');
  }, []);

  const fetchManualList = useCallback(async () => {
    if (!session?.token) return;
    setLoadingList(true);
    setListError(null);
    try {
      const res = await fetch('/api/admin-promo-codes?action=manual-list', {
        headers: { 'x-admin-token': session.token },
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        handleAuthExpired(data.error || 'Unauthorized');
        return;
      }
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load manual bookings.');
      }
      setBookings(Array.isArray(data.bookings) ? data.bookings : []);
    } catch (err) {
      setListError(err.message || 'Could not load manual bookings.');
    } finally {
      setLoadingList(false);
    }
  }, [session, handleAuthExpired]);

  useEffect(() => {
    if (session?.token) {
      fetchManualList();
    }
  }, [session, fetchManualList]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError(null);
    if (!usernameInput.trim() || !passwordInput) {
      setLoginError('Please enter your Admin ID and password.');
      return;
    }
    setLoginLoading(true);
    try {
      const res = await fetch('/api/admin-promo-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login',
          username: usernameInput.trim(),
          password: passwordInput,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.token) {
        setLoginError(data.message || 'Invalid Admin ID or password.');
        return;
      }
      const nextSession = {
        token: data.token,
        username: data.username || usernameInput.trim().toLowerCase(),
        loginAt: Date.now(),
      };
      localStorage.setItem(MANUAL_SESSION_KEY, JSON.stringify(nextSession));
      setSession(nextSession);
      setPasswordInput('');
    } catch (_) {
      setLoginError('Could not connect to server. Please try again.');
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem(MANUAL_SESSION_KEY);
    setSession(null);
    setBookings([]);
    setLastIssued([]);
  };

  const updateAttendee = (idx, field, val) => {
    setAttendees((prev) => prev.map((item, i) => (i === idx ? { ...item, [field]: val } : item)));
  };

  const addAttendeeRow = () => {
    if (attendees.length >= 25) return;
    setAttendees((prev) => [...prev, emptyAttendee()]);
  };

  const removeAttendeeRow = (idx) => {
    if (attendees.length <= 1) return;
    setAttendees((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleIssueSubmit = async (e) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);
    setLastIssued([]);

    for (let i = 0; i < attendees.length; i++) {
      if (!attendees[i].name.trim()) {
        setFormError(`Person #${i + 1}: Please enter full name.`);
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(attendees[i].email.trim())) {
        setFormError(`Person #${i + 1}: Please enter a valid email address.`);
        return;
      }
    }

    setIssuing(true);
    try {
      const res = await fetch('/api/admin-promo-codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-token': session.token,
        },
        body: JSON.stringify({
          action: 'manual-create',
          attendees,
          notes,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        handleAuthExpired(data.error);
        return;
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed issuing manual BR pass.');
      }
      setFormSuccess(data.message || 'Manual BR pass issued and emailed.');
      setLastIssued(Array.isArray(data.emailResults) ? data.emailResults : []);
      setAttendees([emptyAttendee()]);
      setNotes('');
      await fetchManualList();
    } catch (err) {
      setFormError(err.message || 'Could not issue manual BR pass.');
    } finally {
      setIssuing(false);
    }
  };

  const handleResendQr = async (row, overrideEmail = '') => {
    setResendingId(row.id);
    setRowStatusMsg(null);
    try {
      const res = await fetch('/api/admin-promo-codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-token': session.token,
        },
        body: JSON.stringify({
          action: 'manual-resend',
          id: row.id,
          ...(overrideEmail ? { new_email: overrideEmail.trim() } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        handleAuthExpired(data.error);
        return;
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed sending QR email.');
      }
      setRowStatusMsg({ type: 'success', text: data.message || `QR sent to ${row.attendee_email}` });
      setEditingEmailId(null);
      setEditingEmailValue('');
      await fetchManualList();
    } catch (err) {
      setRowStatusMsg({ type: 'error', text: err.message || 'Failed sending QR email.' });
    } finally {
      setResendingId(null);
    }
  };

  const handleDeleteRow = async (row) => {
    setDeletingId(row.id);
    setRowStatusMsg(null);
    try {
      const res = await fetch('/api/admin-promo-codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-token': session.token,
        },
        body: JSON.stringify({
          action: 'manual-delete',
          id: row.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        handleAuthExpired(data.error);
        return;
      }
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed revoking manual BR.');
      }
      setRowStatusMsg({ type: 'success', text: data.message });
      setConfirmDeleteId(null);
      await fetchManualList();
    } catch (err) {
      setRowStatusMsg({ type: 'error', text: err.message || 'Failed deleting pass.' });
    } finally {
      setDeletingId(null);
    }
  };

  const filteredBookings = bookings.filter((b) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      String(b.attendee_name || '').toLowerCase().includes(q) ||
      String(b.attendee_email || '').toLowerCase().includes(q) ||
      String(b.ticket_number || '').toLowerCase().includes(q) ||
      String(b.unique_code || '').toLowerCase().includes(q) ||
      String(b.attendee_college || '').toLowerCase().includes(q)
    );
  });

  if (!session) {
    return (
      <div
        style={{
          minHeight: '88vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '48px 20px',
        }}
      >
        <div
          style={{
            width: '100%',
            maxWidth: 430,
            background: 'linear-gradient(160deg, rgba(28, 12, 16, 0.96) 0%, rgba(12, 5, 8, 0.98) 100%)',
            border: '1px solid rgba(212, 175, 55, 0.3)',
            borderRadius: 20,
            padding: '34px 28px',
            boxShadow: '0 24px 60px rgba(0, 0, 0, 0.75)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                background: 'rgba(220, 38, 38, 0.14)',
                border: '1px solid rgba(220, 38, 38, 0.35)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Lock size={20} color="#ef4444" />
            </div>
            <div>
              <p style={{ margin: 0, fontSize: 11, fontWeight: 700, letterSpacing: 1.5, color: '#d4af37', textTransform: 'uppercase' }}>
                Private Admin Desk
              </p>
              <h1 className="crx-display" style={{ margin: 0, fontSize: 26, color: '#f5f0e8' }}>
                MANUAL BOOKING
              </h1>
            </div>
          </div>

          <p style={{ fontSize: 13.5, color: '#b0a898', lineHeight: 1.6, margin: '0 0 22px' }}>
            Sign in with your Admin Portal credentials to issue payment-free Basic Registrations directly into the private <code style={{ color: '#f5f0e8' }}>failure</code> table.
          </p>

          {loginError && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 10,
                background: 'rgba(220, 38, 38, 0.14)',
                border: '1px solid rgba(220, 38, 38, 0.45)',
                color: '#fca5a5',
                fontSize: 13,
                marginBottom: 16,
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span>{loginError}</span>
            </div>
          )}

          <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#d4c5b9', marginBottom: 6 }}>
                Admin ID
              </label>
              <div style={{ position: 'relative' }}>
                <User size={15} color="#a1a1aa" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type="text"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="Enter Admin ID"
                  autoComplete="username"
                  style={{
                    width: '100%',
                    padding: '11px 12px 11px 36px',
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.14)',
                    background: 'rgba(0,0,0,0.45)',
                    color: '#f5f0e8',
                    fontSize: 14,
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11.5, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#d4c5b9', marginBottom: 6 }}>
                Password
              </label>
              <div style={{ position: 'relative' }}>
                <Key size={15} color="#a1a1aa" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="Enter Admin Password"
                  autoComplete="current-password"
                  style={{
                    width: '100%',
                    padding: '11px 38px 11px 36px',
                    borderRadius: 10,
                    border: '1px solid rgba(255,255,255,0.14)',
                    background: 'rgba(0,0,0,0.45)',
                    color: '#f5f0e8',
                    fontSize: 14,
                    boxSizing: 'border-box',
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label="Toggle password visibility"
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    color: '#a1a1aa',
                    cursor: 'pointer',
                    padding: 4,
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loginLoading}
              style={{
                marginTop: 6,
                padding: '12px 18px',
                borderRadius: 10,
                border: 'none',
                background: 'linear-gradient(135deg, #DC2626 0%, #991b1b 100%)',
                color: '#fff',
                fontSize: 14,
                fontWeight: 700,
                letterSpacing: 0.6,
                cursor: loginLoading ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              {loginLoading ? 'Verifying...' : 'Unlock Manual Booking Portal'}
              <ArrowRight size={16} />
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', padding: '104px 20px 64px' }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 16,
          marginBottom: 26,
        }}
      >
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 12px', borderRadius: 999, background: 'rgba(212, 175, 55, 0.12)', border: '1px solid rgba(212, 175, 55, 0.35)', color: '#d4af37', fontSize: 11, fontWeight: 700, letterSpacing: 1.2, textTransform: 'uppercase', marginBottom: 8 }}>
            <ShieldCheck size={13} />
            Private Manual BR Portal • {session.username}
          </div>
          <h1 className="crx-display" style={{ margin: 0, fontSize: 'clamp(28px, 4vw, 40px)', color: '#f5f0e8' }}>
            MANUAL BOOKING DESK
          </h1>
          <p style={{ margin: '6px 0 0', fontSize: 13.5, color: '#b0a898' }}>
            Issue scannable BR QR passes directly into the private <code style={{ color: '#f5f0e8' }}>failure</code> table without payment gateway.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10 }}>
          <button
            type="button"
            onClick={fetchManualList}
            disabled={loadingList}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '9px 14px',
              borderRadius: 10,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'rgba(255,255,255,0.05)',
              color: '#f5f0e8',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleLogout}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '9px 14px',
              borderRadius: 10,
              border: '1px solid rgba(220, 38, 38, 0.45)',
              background: 'rgba(220, 38, 38, 0.12)',
              color: '#fca5a5',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <LogOut size={14} />
            Log Out
          </button>
        </div>
      </div>

      {/* Main Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))',
          gap: 24,
          alignItems: 'start',
        }}
      >
        {/* Left: Issue Form */}
        <div
          style={{
            background: 'linear-gradient(160deg, rgba(26, 10, 14, 0.94) 0%, rgba(11, 4, 7, 0.98) 100%)',
            border: '1px solid rgba(212, 175, 55, 0.25)',
            borderRadius: 18,
            padding: 24,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <QrCode size={20} color="#d4af37" />
              <h2 className="crx-display" style={{ margin: 0, fontSize: 22, color: '#f5f0e8' }}>
                ISSUE MANUAL BR
              </h2>
            </div>
            <button
              type="button"
              onClick={addAttendeeRow}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 11px',
                borderRadius: 8,
                border: '1px solid rgba(212, 175, 55, 0.4)',
                background: 'rgba(212, 175, 55, 0.1)',
                color: '#d4af37',
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <PlusCircle size={13} />
              Add Person ({attendees.length})
            </button>
          </div>

          {formError && (
            <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(220,38,38,0.14)', border: '1px solid rgba(220,38,38,0.45)', color: '#fca5a5', fontSize: 13, marginBottom: 14 }}>
              {formError}
            </div>
          )}

          {formSuccess && (
            <div style={{ padding: '12px 14px', borderRadius: 10, background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.4)', color: '#86efac', fontSize: 13, marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                <CheckCircle2 size={16} />
                {formSuccess}
              </div>
              {lastIssued.length > 0 && (
                <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>
                  {lastIssued.map((r) => (
                    <li key={r.id || r.ticket_number}>
                      <strong>{r.ticket_number}</strong> → {r.email} ({r.success ? (r.suppressed ? 'Preview Suppressed' : 'Email Sent') : `Email Failed: ${r.error}`})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <form onSubmit={handleIssueSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {attendees.map((person, idx) => (
              <div
                key={idx}
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: '#d4af37', letterSpacing: 0.8, textTransform: 'uppercase' }}>
                    Attendee #{idx + 1}
                  </span>
                  {attendees.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeAttendeeRow(idx)}
                      style={{ background: 'none', border: 'none', color: '#f87171', fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <Trash2 size={12} /> Remove
                    </button>
                  )}
                </div>

                <div style={{ position: 'relative' }}>
                  <User size={14} color="#a1a1aa" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="text"
                    required
                    value={person.name}
                    onChange={(e) => updateAttendee(idx, 'name', e.target.value)}
                    placeholder="Full Name *"
                    style={{ width: '100%', padding: '9px 10px 9px 32px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 13.5, boxSizing: 'border-box' }}
                  />
                </div>

                <div style={{ position: 'relative' }}>
                  <Mail size={14} color="#a1a1aa" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
                  <input
                    type="email"
                    required
                    value={person.email}
                    onChange={(e) => updateAttendee(idx, 'email', e.target.value)}
                    placeholder="Email Address (receives QR pass) *"
                    style={{ width: '100%', padding: '9px 10px 9px 32px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 13.5, boxSizing: 'border-box' }}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div style={{ position: 'relative' }}>
                    <Phone size={13} color="#a1a1aa" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      type="text"
                      value={person.phone}
                      onChange={(e) => updateAttendee(idx, 'phone', e.target.value)}
                      placeholder="Phone (optional)"
                      style={{ width: '100%', padding: '8px 10px 8px 30px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(0,0,0,0.35)', color: '#fff', fontSize: 13, boxSizing: 'border-box' }}
                    />
                  </div>
                  <div style={{ position: 'relative' }}>
                    <Building2 size={13} color="#a1a1aa" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
                    <input
                      type="text"
                      value={person.college}
                      onChange={(e) => updateAttendee(idx, 'college', e.target.value)}
                      placeholder="College (optional)"
                      style={{ width: '100%', padding: '8px 10px 8px 30px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(0,0,0,0.35)', color: '#fff', fontSize: 13, boxSizing: 'border-box' }}
                    />
                  </div>
                </div>
              </div>
            ))}

            <div style={{ position: 'relative' }}>
              <FileText size={14} color="#a1a1aa" style={{ position: 'absolute', left: 10, top: 12 }} />
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Internal notes (optional, e.g. Guest / Sponsor / Cash)"
                style={{ width: '100%', padding: '9px 10px 9px 32px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)', background: 'rgba(0,0,0,0.35)', color: '#fff', fontSize: 13, boxSizing: 'border-box' }}
              />
            </div>

            <button
              type="submit"
              disabled={issuing}
              style={{
                padding: '12px 18px',
                borderRadius: 10,
                border: 'none',
                background: 'linear-gradient(135deg, #DC2626 0%, #991b1b 100%)',
                color: '#fff',
                fontSize: 14,
                fontWeight: 700,
                cursor: issuing ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
              }}
            >
              <Send size={15} />
              {issuing ? 'Issuing & Sending QR Email...' : `Issue ${attendees.length} Manual BR Pass${attendees.length > 1 ? 'es' : ''} & Email QR`}
            </button>
          </form>
        </div>

        {/* Right: Issued Manual Passes Table */}
        <div
          style={{
            background: 'linear-gradient(160deg, rgba(20, 8, 12, 0.94) 0%, rgba(10, 4, 7, 0.98) 100%)',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            borderRadius: 18,
            padding: 24,
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            <h2 className="crx-display" style={{ margin: 0, fontSize: 22, color: '#f5f0e8' }}>
              FAILURE TABLE ({bookings.length})
            </h2>
            <div style={{ position: 'relative', flex: '1 1 200px', maxWidth: 260 }}>
              <Search size={14} color="#a1a1aa" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, email, ticket..."
                style={{ width: '100%', padding: '8px 10px 8px 32px', borderRadius: 8, border: '1px solid rgba(255,255,255,0.14)', background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 13, boxSizing: 'border-box' }}
              />
            </div>
          </div>

          {listError && (
            <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(220,38,38,0.14)', border: '1px solid rgba(220,38,38,0.45)', color: '#fca5a5', fontSize: 13, marginBottom: 12 }}>
              {listError}
            </div>
          )}

          {rowStatusMsg && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 8,
                background: rowStatusMsg.type === 'success' ? 'rgba(34,197,94,0.12)' : 'rgba(220,38,38,0.14)',
                border: `1px solid ${rowStatusMsg.type === 'success' ? 'rgba(34,197,94,0.4)' : 'rgba(220,38,38,0.45)'}`,
                color: rowStatusMsg.type === 'success' ? '#86efac' : '#fca5a5',
                fontSize: 12.5,
                marginBottom: 12,
              }}
            >
              {rowStatusMsg.text}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 620, overflowY: 'auto', paddingRight: 4 }}>
            {loadingList && bookings.length === 0 ? (
              <p style={{ color: '#a1a1aa', fontSize: 13.5 }}>Loading manual bookings...</p>
            ) : filteredBookings.length === 0 ? (
              <p style={{ color: '#a1a1aa', fontSize: 13.5 }}>No manual BR passes issued yet.</p>
            ) : (
              filteredBookings.map((row) => (
                <div
                  key={row.id}
                  style={{
                    padding: 14,
                    borderRadius: 12,
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid rgba(255,255,255,0.09)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
                    <div>
                      <div style={{ fontSize: 14.5, fontWeight: 700, color: '#f5f0e8' }}>{row.attendee_name}</div>
                      <div style={{ fontSize: 12.5, color: '#b0a898', marginTop: 2 }}>{row.attendee_email}</div>
                      <div style={{ fontSize: 11.5, color: '#8e857a', marginTop: 4, fontFamily: 'monospace' }}>
                        {row.ticket_number}
                        {row.unique_code ? ` • Gate #${row.unique_code}` : ''}
                        {row.attendee_college ? ` • ${row.attendee_college}` : ''}
                      </div>
                      {row.notes && (
                        <div style={{ fontSize: 11.5, color: '#d4af37', marginTop: 4 }}>
                          Note: {row.notes}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: row.email_sent ? 'rgba(34,197,94,0.14)' : 'rgba(234,179,8,0.14)', color: row.email_sent ? '#86efac' : '#fde047', border: `1px solid ${row.email_sent ? 'rgba(34,197,94,0.35)' : 'rgba(234,179,8,0.35)'}` }}>
                          {row.email_sent ? 'QR EMAILED' : 'EMAIL PENDING'}
                        </span>
                        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: 'rgba(212,175,55,0.12)', color: '#d4af37', border: '1px solid rgba(212,175,55,0.3)' }}>
                          SCANS: {(row.checkins || []).length}/4
                        </span>
                      </div>

                      <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        <button
                          type="button"
                          disabled={resendingId === row.id}
                          onClick={() => handleResendQr(row)}
                          style={{
                            padding: '5px 9px',
                            borderRadius: 7,
                            border: '1px solid rgba(255,255,255,0.16)',
                            background: 'rgba(255,255,255,0.06)',
                            color: '#f5f0e8',
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          {resendingId === row.id ? 'Sending...' : 'Resend QR'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (editingEmailId === row.id) {
                              setEditingEmailId(null);
                            } else {
                              setEditingEmailId(row.id);
                              setEditingEmailValue(row.attendee_email || '');
                            }
                          }}
                          style={{
                            padding: '5px 9px',
                            borderRadius: 7,
                            border: '1px solid rgba(212,175,55,0.35)',
                            background: 'rgba(212,175,55,0.1)',
                            color: '#d4af37',
                            fontSize: 11.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                          }}
                        >
                          Edit Email
                        </button>
                        {confirmDeleteId === row.id ? (
                          <button
                            type="button"
                            disabled={deletingId === row.id}
                            onClick={() => handleDeleteRow(row)}
                            style={{
                              padding: '5px 9px',
                              borderRadius: 7,
                              border: '1px solid rgba(220,38,38,0.6)',
                              background: '#DC2626',
                              color: '#fff',
                              fontSize: 11.5,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            {deletingId === row.id ? 'Revoking...' : 'Confirm'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(row.id)}
                            style={{
                              padding: '5px 9px',
                              borderRadius: 7,
                              border: '1px solid rgba(220,38,38,0.35)',
                              background: 'rgba(220,38,38,0.1)',
                              color: '#fca5a5',
                              fontSize: 11.5,
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {editingEmailId === row.id && (
                    <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                      <input
                        type="email"
                        value={editingEmailValue}
                        onChange={(e) => setEditingEmailValue(e.target.value)}
                        placeholder="Corrected email address"
                        style={{ flex: 1, padding: '7px 10px', borderRadius: 7, border: '1px solid rgba(255,255,255,0.16)', background: 'rgba(0,0,0,0.45)', color: '#fff', fontSize: 12.5 }}
                      />
                      <button
                        type="button"
                        disabled={resendingId === row.id}
                        onClick={() => handleResendQr(row, editingEmailValue)}
                        style={{
                          padding: '7px 12px',
                          borderRadius: 7,
                          border: 'none',
                          background: '#d4af37',
                          color: '#111',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        Send to New Email
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
