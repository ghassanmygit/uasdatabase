import React, { useState, useEffect, useMemo, useCallback } from 'react';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

// Helper untuk membaca response ORDS (baik format { items: [...] } maupun array langsung [...])
const extractList = (data) => {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  return [];
};

export default function App() {
  // Navigasi Tab: 'explore' | 'circulation' | 'reports'
  const [activeTab, setActiveTab] = useState('explore');

  // State Autentikasi (disimpan di localStorage agar tidak hilang saat refresh)
  const [auth, setAuth] = useState(() => {
    try {
      const saved = localStorage.getItem('smartlib_auth');
      return saved ? JSON.parse(saved) : null; // { role: 'member' | 'staff', token: string, user: object }
    } catch {
      return null;
    }
  });

  // Modal Login
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [loginRole, setLoginRole] = useState('member'); // 'member' | 'staff'
  const [loginIdentifier, setLoginIdentifier] = useState(''); // email untuk member, username untuk staff
  const [loginPassword, setLoginPassword] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Data Publik
  const [books, setBooks] = useState([]);
  const [availableCopies, setAvailableCopies] = useState([]);
  const [staffList, setStaffList] = useState([]);

  // Data Terproteksi (Butuh Token)
  const [activeLoans, setActiveLoans] = useState([]);
  const [loanReports, setLoanReports] = useState([]);

  // Filter & Pencarian Katalog
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedBook, setSelectedBook] = useState(null);

  // Form Peminjaman Baru (Member)
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [selectedCopyId, setSelectedCopyId] = useState('');
  const [dueDate, setDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().split('T')[0];
  });

  // Status UI & Notifikasi
  const [loadingPublic, setLoadingPublic] = useState(true);
  const [loadingProtected, setLoadingProtected] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [returningId, setReturningId] = useState(null);
  const [toast, setToast] = useState(null); // { type: 'success' | 'error', message: string }

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4500);
  }, []);

  // Simpan / hapus sesi di localStorage
  const updateAuthSession = (sessionData) => {
    setAuth(sessionData);
    if (sessionData) {
      localStorage.setItem('smartlib_auth', JSON.stringify(sessionData));
    } else {
      localStorage.removeItem('smartlib_auth');
    }
  };

  // Handle jika token expired / 401
  const handleUnauthorized = useCallback(() => {
    updateAuthSession(null);
    setActiveLoans([]);
    setLoanReports([]);
    setShowLoginModal(true);
    showToast('error', 'Sesi login telah berakhir atau tidak valid. Silakan login kembali.');
  }, [showToast]);

  // 1. Fetch Data Publik (Books, Copies Available, Staff)
  const fetchPublicData = useCallback(async () => {
    setLoadingPublic(true);
    try {
      const [booksRes, copiesRes, staffRes] = await Promise.all([
        fetch(`${API_BASE_URL}/books/`),
        fetch(`${API_BASE_URL}/copies/available/`),
        fetch(`${API_BASE_URL}/staff/`)
      ]);

      if (booksRes.ok) setBooks(extractList(await booksRes.json()));
      if (copiesRes.ok) setAvailableCopies(extractList(await copiesRes.json()));
      if (staffRes.ok) setStaffList(extractList(await staffRes.json()));
    } catch (err) {
      console.error('Gagal memuat data publik:', err);
      showToast('error', 'Gagal terhubung ke server katalog perpustakaan.');
    } finally {
      setLoadingPublic(false);
    }
  }, [showToast]);

  // 2. Fetch Data Terproteksi sesuai Role (Member vs Staff)
  const fetchProtectedData = useCallback(async () => {
    if (!auth?.token) {
      setActiveLoans([]);
      setLoanReports([]);
      return;
    }

    setLoadingProtected(true);
    const headers = {
      Authorization: `Bearer ${auth.token}`,
      'Content-Type': 'application/json'
    };

    try {
      if (auth.role === 'member') {
        const [activeRes, reportRes] = await Promise.all([
          fetch(`${API_BASE_URL}/loans/active/`, { headers }),
          fetch(`${API_BASE_URL}/reports/loans/members/`, { headers })
        ]);

        if (activeRes.status === 401 || reportRes.status === 401) {
          handleUnauthorized();
          return;
        }

        if (activeRes.ok) setActiveLoans(extractList(await activeRes.json()));
        if (reportRes.ok) setLoanReports(extractList(await reportRes.json()));
      } else if (auth.role === 'staff') {
        const reportRes = await fetch(`${API_BASE_URL}/reports/loans/staff/`, { headers });

        if (reportRes.status === 401) {
          handleUnauthorized();
          return;
        }

        if (reportRes.ok) setLoanReports(extractList(await reportRes.json()));
        setActiveLoans([]);
      }
    } catch (err) {
      console.error('Gagal memuat data terproteksi:', err);
      showToast('error', 'Gagal memuat data transaksi dari server.');
    } finally {
      setLoadingProtected(false);
    }
  }, [auth, handleUnauthorized, showToast]);

  useEffect(() => {
    fetchPublicData();
  }, [fetchPublicData]);

  useEffect(() => {
    fetchProtectedData();
  }, [fetchProtectedData]);

  // Ekstrak kategori unik dari daftar buku
  const categories = useMemo(() => {
    const unique = new Set(books.map((b) => b.category_name).filter(Boolean));
    return ['ALL', ...Array.from(unique)];
  }, [books]);

  // Hitung stok eksemplar tersedia per book_id
  const stockByBookId = useMemo(() => {
    const map = {};
    availableCopies.forEach((copy) => {
      map[copy.book_id] = (map[copy.book_id] || 0) + 1;
    });
    return map;
  }, [availableCopies]);

  // Filter buku berdasarkan pencarian & kategori
  const filteredBooks = useMemo(() => {
    return books.filter((book) => {
      const matchCategory =
        selectedCategory === 'ALL' || book.category_name === selectedCategory;
      const q = searchQuery.toLowerCase().trim();
      const matchQuery =
        !q ||
        (book.title && book.title.toLowerCase().includes(q)) ||
        (book.isbn && book.isbn.toLowerCase().includes(q)) ||
        (book.publisher_name && book.publisher_name.toLowerCase().includes(q));
      return matchCategory && matchQuery;
    });
  }, [books, selectedCategory, searchQuery]);

  // Handler Login (Member & Staff)
  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);

    const isMember = loginRole === 'member';
    const endpoint = isMember ? '/auth/members/login/' : '/auth/staff/login/';
    const payload = isMember
      ? { email: loginIdentifier.trim(), password: loginPassword }
      : { username: loginIdentifier.trim(), password: loginPassword };

    try {
      const res = await fetch(`${API_BASE_URL}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        setLoginError(data.message || 'Kredensial tidak valid.');
        return;
      }

      const sessionData = {
        role: loginRole,
        token: data.token,
        user: isMember
          ? { id: data.member_id, name: data.name, email: data.email }
          : { id: data.staff_id, name: data.name, email: data.email, username: data.username }
      };

      updateAuthSession(sessionData);
      setShowLoginModal(false);
      setLoginIdentifier('');
      setLoginPassword('');
      showToast('success', data.message || `Selamat datang, ${data.name}!`);

      // Arahkan Staff langsung ke Laporan jika sebelumnya di Sirkulasi
      if (!isMember && activeTab === 'circulation') {
        setActiveTab('reports');
      }
    } catch (err) {
      console.error('Login error:', err);
      setLoginError('Terjadi kesalahan jaringan saat mencoba login.');
    } finally {
      setLoginLoading(false);
    }
  };

  // Handler Logout
  const handleLogout = async () => {
    if (auth?.role === 'member' && auth?.token) {
      try {
        await fetch(`${API_BASE_URL}/auth/members/logout/`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${auth.token}`,
            'Content-Type': 'application/json'
          }
        });
      } catch (err) {
        console.warn('Logout endpoint warning:', err);
      }
    }

    updateAuthSession(null);
    setActiveLoans([]);
    setLoanReports([]);
    setActiveTab('explore');
    showToast('success', 'Anda telah keluar dari sistem.');
  };

  // Handler Submit Peminjaman Baru (POST /loans/)
  const handleCreateLoan = async (e) => {
    e.preventDefault();
    if (!auth || auth.role !== 'member') {
      setShowLoginModal(true);
      return;
    }
    if (!selectedStaffId || !selectedCopyId || !dueDate) {
      showToast('error', 'Harap lengkapi petugas, eksemplar buku, dan tanggal jatuh tempo.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/loans/`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          staff_id: Number(selectedStaffId),
          copy_id: Number(selectedCopyId),
          due_date: dueDate
        })
      });

      if (res.status === 401) {
        handleUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast('error', data.message || 'Gagal memproses peminjaman.');
        return;
      }

      showToast('success', `${data.message} (ID Pinjam: #${data.loan_id})`);
      setSelectedCopyId('');
      await Promise.all([fetchPublicData(), fetchProtectedData()]);
    } catch (err) {
      console.error('Borrow error:', err);
      showToast('error', 'Terjadi kesalahan saat mengirim transaksi peminjaman.');
    } finally {
      setSubmitting(false);
    }
  };

  // Handler Pengembalian Buku (POST /loans/:loan_id/return/)
  const handleReturnBook = async (loanId) => {
    if (!auth || auth.role !== 'member') return;

    setReturningId(loanId);
    try {
      const res = await fetch(`${API_BASE_URL}/loans/${loanId}/return/`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${auth.token}`,
          'Content-Type': 'application/json'
        }
      });

      if (res.status === 401) {
        handleUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast('error', data.message || 'Gagal mengembalikan buku.');
        return;
      }

      showToast('success', data.message || 'Buku berhasil dikembalikan.');
      await Promise.all([fetchPublicData(), fetchProtectedData()]);
    } catch (err) {
      console.error('Return error:', err);
      showToast('error', 'Terjadi kesalahan saat memproses pengembalian.');
    } finally {
      setReturningId(null);
    }
  };

  // Komponen Gate jika belum login saat membuka tab terproteksi
  const renderAuthRequiredCard = (title, description, preferredRole = 'member') => (
    <div className="max-w-lg mx-auto my-12 bg-white border border-[#D8E2DC] rounded-2xl p-8 text-center shadow-sm">
      <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-[#E8EFEA] text-[#3A5A40] flex items-center justify-center">
        <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
      </div>
      <h3 className="text-xl font-bold text-[#2C3E35] mb-2">{title}</h3>
      <p className="text-sm text-[#5C6F65] mb-6 leading-relaxed">{description}</p>
      <button
        onClick={() => {
          setLoginRole(preferredRole);
          setLoginError('');
          setShowLoginModal(true);
        }}
        className="px-6 py-2.5 bg-[#3A5A40] hover:bg-[#2F4A34] text-white font-medium rounded-xl transition cursor-pointer"
      >
        Login Sekarang
      </button>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F7F5F0] text-[#2C3E35] flex flex-col font-sans">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl shadow-lg border text-sm font-medium flex items-center gap-2.5 transition-all ${
            toast.type === 'success'
              ? 'bg-[#3A5A40] text-white border-[#2F4A34]'
              : 'bg-red-600 text-white border-red-700'
          }`}
        >
          <span>{toast.type === 'success' ? '✓' : '!'}</span>
          <span>{toast.message}</span>
        </div>
      )}

      {/* Header / Navbar */}
      <header className="sticky top-0 z-30 bg-[#FAF9F6]/95 backdrop-blur border-b border-[#E2DFD7]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Logo */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#3A5A40] text-white flex items-center justify-center font-bold text-lg shadow-xs">
              S
            </div>
            <div>
              <h1 className="font-bold text-base sm:text-lg leading-tight text-[#2C3E35]">
                Smart Library
              </h1>
              <p className="text-[11px] text-[#6B7E74] hidden sm:block">
                Oracle APEX & ORDS System
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex items-center gap-1 sm:gap-2 bg-[#EFECE4] p-1 rounded-xl">
            <button
              onClick={() => setActiveTab('explore')}
              className={`px-3 sm:px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition cursor-pointer ${
                activeTab === 'explore'
                  ? 'bg-white text-[#3A5A40] shadow-xs'
                  : 'text-[#5C6F65] hover:text-[#2C3E35]'
              }`}
            >
              Explore Books
            </button>
            <button
              onClick={() => setActiveTab('circulation')}
              className={`px-3 sm:px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'circulation'
                  ? 'bg-white text-[#3A5A40] shadow-xs'
                  : 'text-[#5C6F65] hover:text-[#2C3E35]'
              }`}
            >
              <span>Pinjam & Kembali</span>
              {auth?.role === 'member' && activeLoans.length > 0 && (
                <span className="px-1.5 py-0.2 text-[10px] rounded-full bg-[#3A5A40] text-white">
                  {activeLoans.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('reports')}
              className={`px-3 sm:px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition cursor-pointer ${
                activeTab === 'reports'
                  ? 'bg-white text-[#3A5A40] shadow-xs'
                  : 'text-[#5C6F65] hover:text-[#2C3E35]'
              }`}
            >
              Laporan & Denda
            </button>
          </nav>

          {/* Status Auth / Tombol Login & Logout */}
          <div className="flex items-center gap-2.5">
            {auth ? (
              <div className="flex items-center gap-2.5">
                <div className="text-right hidden md:block">
                  <p className="text-xs font-semibold text-[#2C3E35] leading-tight">
                    {auth.user.name}
                  </p>
                  <span className="inline-block text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#E8EFEA] text-[#3A5A40] font-semibold">
                    {auth.role}
                  </span>
                </div>
                <button
                  onClick={handleLogout}
                  className="px-3 py-1.5 text-xs sm:text-sm font-medium rounded-xl border border-red-200 text-red-700 bg-red-50 hover:bg-red-100 transition cursor-pointer"
                >
                  Logout
                </button>
              </div>
            ) : (
              <button
                onClick={() => {
                  setLoginError('');
                  setShowLoginModal(true);
                }}
                className="px-4 py-2 text-xs sm:text-sm font-medium rounded-xl bg-[#3A5A40] hover:bg-[#2F4A34] text-white transition shadow-xs cursor-pointer"
              >
                Login
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {/* ================= TAB 1: EXPLORE BOOKS (PUBLIK) ================= */}
        {activeTab === 'explore' && (
          <section className="space-y-6">
            {/* Search & Filter Bar */}
            <div className="bg-white p-4 sm:p-5 rounded-2xl border border-[#E2DFD7] shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari judul buku, ISBN, atau penerbit..."
                    className="w-full pl-4 pr-10 py-2.5 bg-[#F7F5F0] border border-[#D8E2DC] rounded-xl text-sm focus:outline-none focus:border-[#3A5A40]"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-3 top-2.5 text-xs text-gray-400 hover:text-gray-600"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <div className="text-xs text-[#6B7E74] shrink-0">
                  Menampilkan <strong className="text-[#2C3E35]">{filteredBooks.length}</strong> judul buku
                </div>
              </div>

              {/* Category Pills */}
              <div className="flex flex-wrap gap-2">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition cursor-pointer ${
                      selectedCategory === cat
                        ? 'bg-[#3A5A40] text-white'
                        : 'bg-[#F0EFEA] text-[#5C6F65] hover:bg-[#E2E6DF]'
                    }`}
                  >
                    {cat === 'ALL' ? 'Semua Kategori' : cat}
                  </button>
                ))}
              </div>
            </div>

            {/* Book Grid */}
            {loadingPublic ? (
              <div className="text-center py-16 text-sm text-[#6B7E74]">
                Memuat katalog koleksi buku...
              </div>
            ) : filteredBooks.length === 0 ? (
              <div className="text-center py-16 bg-white rounded-2xl border border-[#E2DFD7] text-sm text-[#6B7E74]">
                Tidak ada buku yang cocok dengan filter pencarian.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                {filteredBooks.map((book) => {
                  const availableCount = stockByBookId[book.book_id] || 0;
                  return (
                    <div
                      key={book.book_id}
                      onClick={() => setSelectedBook(book)}
                      className="bg-white rounded-2xl border border-[#E2DFD7] overflow-hidden hover:shadow-md transition flex flex-col cursor-pointer group"
                    >
                      <div className="h-44 bg-[#E8EFEA] relative overflow-hidden flex items-center justify-center">
                        {book.cover_url ? (
                          <img
                            src={book.cover_url}
                            alt={book.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : (
                          <span className="text-4xl font-bold text-[#3A5A40]/30">
                            {book.title?.charAt(0) || 'B'}
                          </span>
                        )}
                        <span
                          className={`absolute top-3 right-3 px-2.5 py-1 rounded-full text-[11px] font-semibold shadow-xs ${
                            availableCount > 0
                              ? 'bg-[#3A5A40] text-white'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {availableCount > 0 ? `${availableCount} Tersedia` : 'Stok Habis'}
                        </span>
                      </div>

                      <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                        <div>
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#588157]">
                            {book.category_name || 'Umum'}
                          </span>
                          <h3 className="font-bold text-sm text-[#2C3E35] line-clamp-2 mt-1">
                            {book.title}
                          </h3>
                          <p className="text-xs text-[#6B7E74] mt-1">
                            {book.publisher_name || '-'} • {book.publication_year || '-'}
                          </p>
                        </div>
                        <div className="pt-2 border-t border-[#F0EFEA] flex items-center justify-between text-[11px] text-[#6B7E74]">
                          <span>ISBN: {book.isbn || '-'}</span>
                          <span className="text-[#3A5A40] font-medium">Detail →</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ================= TAB 2: PINJAM & KEMBALI (BUTUH TOKEN MEMBER) ================= */}
        {activeTab === 'circulation' && (
          <section>
            {!auth ? (
              renderAuthRequiredCard(
                'Login Anggota Diperlukan',
                'Silakan login menggunakan akun Member terlebih dahulu untuk mengakses formulir peminjaman dan daftar buku yang sedang Anda pinjam.',
                'member'
              )
            ) : auth.role !== 'member' ? (
              <div className="max-w-lg mx-auto my-12 bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center">
                <h3 className="font-bold text-amber-900 mb-1">Akses Khusus Member</h3>
                <p className="text-sm text-amber-800 mb-4">
                  Anda sedang login sebagai <strong>Staff ({auth.user.name})</strong>. Transaksi peminjaman dan pengembalian mandiri menggunakan token sesi Member.
                </p>
                <button
                  onClick={() => setActiveTab('reports')}
                  className="px-4 py-2 bg-[#3A5A40] text-white text-sm rounded-xl cursor-pointer"
                >
                  Lihat Laporan Peminjaman Staff
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Kolom Kiri: Form Peminjaman Baru */}
                <div className="lg:col-span-5 bg-white p-6 rounded-2xl border border-[#E2DFD7] shadow-xs h-fit">
                  <h2 className="text-lg font-bold text-[#2C3E35] mb-1">Form Peminjaman Buku</h2>
                  <p className="text-xs text-[#6B7E74] mb-5">
                    Identitas peminjam otomatis terdeteksi dari sesi token Anda.
                  </p>

                  <form onSubmit={handleCreateLoan} className="space-y-4">
                    {/* Info Peminjam dari Token */}
                    <div className="p-3.5 rounded-xl bg-[#F2F6F3] border border-[#D8E2DC]">
                      <span className="text-[11px] uppercase tracking-wider text-[#588157] font-semibold">
                        Anggota Peminjam
                      </span>
                      <p className="text-sm font-bold text-[#2C3E35]">{auth.user.name}</p>
                      <p className="text-xs text-[#6B7E74]">
                        ID Member #{auth.user.id} • {auth.user.email}
                      </p>
                    </div>

                    {/* Pilih Eksemplar Buku Tersedia */}
                    <div>
                      <label className="block text-xs font-semibold text-[#2C3E35] mb-1.5">
                        Eksemplar Buku Tersedia (Barcode)
                      </label>
                      <select
                        value={selectedCopyId}
                        onChange={(e) => setSelectedCopyId(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 bg-[#F7F5F0] border border-[#D8E2DC] rounded-xl text-sm focus:outline-none focus:border-[#3A5A40]"
                      >
                        <option value="">-- Pilih Buku & Barcode --</option>
                        {availableCopies.map((copy) => (
                          <option key={copy.copy_id} value={copy.copy_id}>
                            [{copy.barcode}] {copy.book_title}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Pilih Petugas */}
                    <div>
                      <label className="block text-xs font-semibold text-[#2C3E35] mb-1.5">
                        Petugas Layanan
                      </label>
                      <select
                        value={selectedStaffId}
                        onChange={(e) => setSelectedStaffId(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 bg-[#F7F5F0] border border-[#D8E2DC] rounded-xl text-sm focus:outline-none focus:border-[#3A5A40]"
                      >
                        <option value="">-- Pilih Petugas --</option>
                        {staffList.map((st) => (
                          <option key={st.staff_id} value={st.staff_id}>
                            {st.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Tanggal Jatuh Tempo */}
                    <div>
                      <label className="block text-xs font-semibold text-[#2C3E35] mb-1.5">
                        Tanggal Jatuh Tempo
                      </label>
                      <input
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 bg-[#F7F5F0] border border-[#D8E2DC] rounded-xl text-sm focus:outline-none focus:border-[#3A5A40]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 bg-[#3A5A40] hover:bg-[#2F4A34] disabled:opacity-50 text-white font-semibold text-sm rounded-xl transition cursor-pointer"
                    >
                      {submitting ? 'Memproses Peminjaman...' : 'Ajukan Peminjaman'}
                    </button>
                  </form>
                </div>

                {/* Kolom Kanan: Daftar Buku yang Sedang Dipinjam */}
                <div className="lg:col-span-7 bg-white p-6 rounded-2xl border border-[#E2DFD7] shadow-xs">
                  <div className="flex items-center justify-between mb-5">
                    <div>
                      <h2 className="text-lg font-bold text-[#2C3E35]">
                        Daftar Buku yang Dipinjam
                      </h2>
                      <p className="text-xs text-[#6B7E74]">
                        Peminjaman aktif milik {auth.user.name}
                      </p>
                    </div>
                    <button
                      onClick={fetchProtectedData}
                      className="text-xs px-3 py-1.5 rounded-lg bg-[#F0EFEA] hover:bg-[#E2E6DF] text-[#2C3E35] cursor-pointer"
                    >
                      Refresh
                    </button>
                  </div>

                  {loadingProtected ? (
                    <div className="py-12 text-center text-sm text-[#6B7E74]">
                      Memuat daftar peminjaman aktif...
                    </div>
                  ) : activeLoans.length === 0 ? (
                    <div className="py-12 text-center bg-[#F7F5F0] rounded-xl text-sm text-[#6B7E74]">
                      Anda tidak memiliki peminjaman buku aktif saat ini.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {activeLoans.map((loan) => {
                        const isOverdue = loan.late_days > 0 || loan.loan_status === 'OVERDUE';
                        return (
                          <div
                            key={loan.loan_id}
                            className="p-4 rounded-xl border border-[#E2DFD7] bg-[#FAF9F6] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-mono px-2 py-0.5 rounded bg-[#E8EFEA] text-[#3A5A40]">
                                  {loan.barcode}
                                </span>
                                <span
                                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                                    isOverdue
                                      ? 'bg-red-100 text-red-700'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {loan.loan_status}
                                </span>
                              </div>
                              <h4 className="font-bold text-sm text-[#2C3E35]">
                                {loan.book_title}
                              </h4>
                              <p className="text-xs text-[#6B7E74]">
                                Pinjam: {loan.loan_date} • Jatuh Tempo:{' '}
                                <strong className={isOverdue ? 'text-red-600' : 'text-[#2C3E35]'}>
                                  {loan.due_date}
                                </strong>
                              </p>
                              {isOverdue && (
                                <p className="text-xs text-red-600 font-medium">
                                  Terlambat {loan.late_days} hari • Estimasi Denda: Rp{' '}
                                  {Number(loan.estimated_fine || 0).toLocaleString('id-ID')}
                                </p>
                              )}
                            </div>

                            <button
                              onClick={() => handleReturnBook(loan.loan_id)}
                              disabled={returningId === loan.loan_id}
                              className="px-4 py-2 bg-[#3A5A40] hover:bg-[#2F4A34] disabled:opacity-50 text-white text-xs font-semibold rounded-xl shrink-0 transition cursor-pointer"
                            >
                              {returningId === loan.loan_id ? 'Memproses...' : 'Kembalikan Buku'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {/* ================= TAB 3: LAPORAN & DENDA (MEMBER / STAFF TOKEN) ================= */}
        {activeTab === 'reports' && (
          <section>
            {!auth ? (
              renderAuthRequiredCard(
                'Login Diperlukan untuk Melihat Laporan',
                'Masuk sebagai Member untuk melihat riwayat transaksi pribadi Anda, atau masuk sebagai Staff untuk memantau seluruh laporan peminjaman dan denda.',
                'member'
              )
            ) : (
              <div className="bg-white p-6 rounded-2xl border border-[#E2DFD7] shadow-xs space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-[#2C3E35]">
                      {auth.role === 'staff'
                        ? 'Laporan Seluruh Peminjaman & Denda (Staff)'
                        : 'Riwayat Peminjaman & Denda Saya'}
                    </h2>
                    <p className="text-xs text-[#6B7E74]">
                      Endpoint aktif:{' '}
                      <code className="bg-[#F0EFEA] px-1.5 py-0.5 rounded">
                        {auth.role === 'staff'
                          ? '/api/reports/loans/staff/'
                          : '/api/reports/loans/members/'}
                      </code>
                    </p>
                  </div>
                  <button
                    onClick={fetchProtectedData}
                    className="self-start sm:self-auto text-xs px-3.5 py-2 rounded-xl bg-[#F0EFEA] hover:bg-[#E2E6DF] text-[#2C3E35] font-medium cursor-pointer"
                  >
                    Muat Ulang Data
                  </button>
                </div>

                {loadingProtected ? (
                  <div className="py-12 text-center text-sm text-[#6B7E74]">
                    Memuat laporan transaksi...
                  </div>
                ) : loanReports.length === 0 ? (
                  <div className="py-12 text-center bg-[#F7F5F0] rounded-xl text-sm text-[#6B7E74]">
                    Belum ada riwayat transaksi peminjaman.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <thead>
                        <tr className="border-b border-[#E2DFD7] text-[#6B7E74] bg-[#FAF9F6]">
                          <th className="py-3 px-3 font-semibold">ID</th>
                          {auth.role === 'staff' && (
                            <th className="py-3 px-3 font-semibold">Anggota</th>
                          )}
                          <th className="py-3 px-3 font-semibold">Judul Buku & Barcode</th>
                          <th className="py-3 px-3 font-semibold">Tgl Pinjam</th>
                          <th className="py-3 px-3 font-semibold">Jatuh Tempo</th>
                          <th className="py-3 px-3 font-semibold">Tgl Kembali</th>
                          <th className="py-3 px-3 font-semibold">Status</th>
                          <th className="py-3 px-3 font-semibold text-right">Denda</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F0EFEA]">
                        {loanReports.map((row) => (
                          <tr key={row.loan_id} className="hover:bg-[#FAF9F6]">
                            <td className="py-3 px-3 font-mono text-xs">#{row.loan_id}</td>
                            {auth.role === 'staff' && (
                              <td className="py-3 px-3 font-medium">{row.member_name}</td>
                            )}
                            <td className="py-3 px-3">
                              <p className="font-semibold text-[#2C3E35]">{row.book_title}</p>
                              <span className="text-[11px] font-mono text-[#6B7E74]">
                                {row.barcode}
                              </span>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">{row.loan_date}</td>
                            <td className="py-3 px-3 whitespace-nowrap">{row.due_date}</td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              {row.return_date || '-'}
                            </td>
                            <td className="py-3 px-3">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                                  row.loan_status === 'RETURNED'
                                    ? 'bg-[#E8EFEA] text-[#3A5A40]'
                                    : row.loan_status === 'OVERDUE'
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {row.loan_status}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right whitespace-nowrap">
                              {Number(row.fine_amount) > 0 ? (
                                <div>
                                  <span className="font-semibold text-red-600">
                                    Rp {Number(row.fine_amount).toLocaleString('id-ID')}
                                  </span>
                                  <span className="block text-[10px] text-[#6B7E74]">
                                    {row.payment_status}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[#6B7E74]">Rp 0</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </main>

      {/* ================= MODAL DETAIL BUKU ================= */}
      {selectedBook && (
        <div
          onClick={() => setSelectedBook(null)}
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-md w-full p-6 border border-[#E2DFD7] shadow-xl space-y-4"
          >
            <div className="flex justify-between items-start gap-3">
              <div>
                <span className="text-xs font-semibold text-[#588157] uppercase">
                  {selectedBook.category_name || 'Umum'}
                </span>
                <h3 className="text-lg font-bold text-[#2C3E35] mt-0.5">
                  {selectedBook.title}
                </h3>
              </div>
              <button
                onClick={() => setSelectedBook(null)}
                className="text-gray-400 hover:text-gray-600 text-lg cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 text-sm text-[#5C6F65] bg-[#F7F5F0] p-4 rounded-xl">
              <p>
                <strong className="text-[#2C3E35]">ISBN:</strong> {selectedBook.isbn || '-'}
              </p>
              <p>
                <strong className="text-[#2C3E35]">Penerbit:</strong>{' '}
                {selectedBook.publisher_name || '-'}
              </p>
              <p>
                <strong className="text-[#2C3E35]">Tahun Terbit:</strong>{' '}
                {selectedBook.publication_year || '-'}
              </p>
              <p>
                <strong className="text-[#2C3E35]">Stok Tersedia:</strong>{' '}
                {stockByBookId[selectedBook.book_id] || 0} eksemplar
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setSelectedBook(null)}
                className="px-4 py-2 text-xs font-medium rounded-xl bg-[#F0EFEA] text-[#2C3E35] cursor-pointer"
              >
                Tutup
              </button>
              <button
                onClick={() => {
                  setSelectedBook(null);
                  setActiveTab('circulation');
                  if (!auth) {
                    setLoginRole('member');
                    setShowLoginModal(true);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-[#3A5A40] text-white cursor-pointer"
              >
                Pinjam Buku Ini
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL LOGIN (MEMBER & STAFF) ================= */}
      {showLoginModal && (
        <div
          onClick={() => setShowLoginModal(false)}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-md w-full p-6 border border-[#E2DFD7] shadow-xl"
          >
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-bold text-[#2C3E35]">Masuk ke Smart Library</h3>
              <button
                onClick={() => setShowLoginModal(false)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Switcher Role: Member vs Staff */}
            <div className="grid grid-cols-2 gap-1.5 bg-[#EFECE4] p-1 rounded-xl mb-5">
              <button
                type="button"
                onClick={() => {
                  setLoginRole('member');
                  setLoginIdentifier('');
                  setLoginError('');
                }}
                className={`py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
                  loginRole === 'member'
                    ? 'bg-white text-[#3A5A40] shadow-xs'
                    : 'text-[#5C6F65]'
                }`}
              >
                Login Anggota (Member)
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginRole('staff');
                  setLoginIdentifier('');
                  setLoginError('');
                }}
                className={`py-2 text-xs font-semibold rounded-lg transition cursor-pointer ${
                  loginRole === 'staff'
                    ? 'bg-white text-[#3A5A40] shadow-xs'
                    : 'text-[#5C6F65]'
                }`}
              >
                Login Petugas (Staff)
              </button>
            </div>

            {loginError && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {loginError}
              </div>
            )}

            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#2C3E35] mb-1.5">
                  {loginRole === 'member' ? 'Email Anggota' : 'Username Staff'}
                </label>
                <input
                  type={loginRole === 'member' ? 'email' : 'text'}
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  placeholder={
                    loginRole === 'member' ? 'contoh@email.com' : 'Masukkan username staff'
                  }
                  required
                  className="w-full px-3.5 py-2.5 bg-[#F7F5F0] border border-[#D8E2DC] rounded-xl text-sm focus:outline-none focus:border-[#3A5A40]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#2C3E35] mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  className="w-full px-3.5 py-2.5 bg-[#F7F5F0] border border-[#D8E2DC] rounded-xl text-sm focus:outline-none focus:border-[#3A5A40]"
                />
              </div>

              <button
                type="submit"
                disabled={loginLoading}
                className="w-full py-2.5 bg-[#3A5A40] hover:bg-[#2F4A34] disabled:opacity-50 text-white font-semibold text-sm rounded-xl transition cursor-pointer"
              >
                {loginLoading
                  ? 'Memverifikasi...'
                  : loginRole === 'member'
                  ? 'Masuk sebagai Member'
                  : 'Masuk sebagai Staff'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}