import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { ArrowLeft, HardHat, Phone, Mail, MapPin, Star, Calendar, CheckCircle, XCircle, Wallet, Briefcase, ShieldCheck, IndianRupee, CreditCard, ExternalLink, Plus, Minus, Gift } from 'lucide-react'
import useWorkerStore from '../store/workers/useWorkerStore'
import workerService from '../services/workerService'
import api from '../services/api'
import StatusBadge from '../components/common/StatusBadge'
import Button from '../components/common/Button'
import Modal from '../components/common/Modal'
import Input from '../components/common/Input'
import Breadcrumb from '../components/layout/Breadcrumb'

export default function WorkerDetails() {
  const { id } = useParams()
  const { selectedWorker: worker, fetchWorkerById, updateWorkerStatus, verifyWorker, updateWorkerWalletBalance, loading, error } = useWorkerStore()
  const [bookings, setBookings] = useState([])
  const [bookingsLoading, setBookingsLoading] = useState(true)
  const [walletModalOpen, setWalletModalOpen] = useState(false)
  const [walletAction, setWalletAction] = useState('credit')
  const [walletAmount, setWalletAmount] = useState('')
  const [walletDesc, setWalletDesc] = useState('')
  const [walletSaving, setWalletSaving] = useState(false)

  useEffect(() => {
    fetchWorkerById(id)
    setBookingsLoading(true)
    workerService.getBookings(id)
      .then((res) => setBookings(res.bookings || res.data?.bookings || []))
      .finally(() => setBookingsLoading(false))
  }, [id])

  if (loading) return <div className="text-center py-12 text-textMuted">Loading worker...</div>
  if (error || !worker) return <div className="text-center py-12 text-textMuted">Worker not found</div>

  const verification = worker.verification || { aadhaar: false, pan: false, bank: false, documents: false }
  const earnings = worker.earnings || { total: 0, thisMonth: 0, pending: 0 }
  const skills = worker.skills || []
  const walletBalance = worker.walletBalance ?? 0

  const openWalletModal = (action) => {
    setWalletAction(action)
    setWalletAmount('')
    setWalletDesc('')
    setWalletModalOpen(true)
  }

  const confirmWalletAction = async () => {
    const amt = parseFloat(walletAmount)
    if (!amt || amt <= 0) return
    setWalletSaving(true)
    try {
      const res = await api.put(`/wallets/${worker._id || id}/${walletAction}`, { amount: amt, description: walletDesc })
      const updatedBal = res?.data?.wallet?.balance ?? res?.wallet?.balance
      if (updatedBal !== undefined) {
        updateWorkerWalletBalance(worker._id || id, updatedBal)
      }
      setWalletModalOpen(false)
    } catch (err) {
      alert(err?.message || 'Action failed')
    } finally {
      setWalletSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <Breadcrumb items={[{ label: 'Workers', path: '/workers' }, { label: worker.fullName }]} />
      
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link to="/workers"><Button variant="ghost" size="sm"><ArrowLeft size={18} /></Button></Link>
          <h1 className="text-2xl font-bold text-textPrimary">{worker.fullName}</h1>
          {worker.labourId && (
            <span className="px-2.5 py-1 bg-accentYellowSoft border border-accentYellow/40 rounded-full text-xs font-bold text-accentAmber uppercase tracking-wide">
              {worker.labourId}
            </span>
          )}
          <StatusBadge status={worker.status} />
          {worker.isOnline && <StatusBadge status="online" label="Online" />}
        </div>
        <div className="flex gap-2">
          {!worker.isVerified && (
            <Button onClick={() => verifyWorker(id)} className="flex items-center gap-2">
              <ShieldCheck size={16} />
              Mark as Verified
            </Button>
          )}
          {worker.status === 'active' ? (
            <Button variant="outline" onClick={() => updateWorkerStatus(id, 'suspended')}>Suspend</Button>
          ) : (
            <Button onClick={() => updateWorkerStatus(id, 'active')}>Activate</Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-surface rounded-xl border border-border p-6">
            <h3 className="text-lg font-semibold text-textPrimary mb-4">Profile Information</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex items-center gap-3">
                <CreditCard size={18} className="text-textMuted" />
                <div>
                  <p className="text-xs text-textMuted">Labour ID</p>
                  <p className="text-sm font-semibold text-textPrimary uppercase">{worker.labourId || 'Not assigned'}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <HardHat size={18} className="text-textMuted" />
                <div>
                  <p className="text-xs text-textMuted">Categories</p>
                  <div className="flex flex-wrap gap-1 mt-0.5">
                    {(worker.categories || []).map((c) => (
                      <span key={c.name} className="px-2 py-0.5 bg-accentYellowSoft rounded text-xs text-textPrimary font-medium">{c.name}</span>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Phone size={18} className="text-textMuted" />
                <div><p className="text-xs text-textMuted">Phone</p><p className="text-sm font-medium text-textPrimary">{worker.phone}</p></div>
              </div>
              <div className="flex items-center gap-3">
                <Mail size={18} className="text-textMuted" />
                <div><p className="text-xs text-textMuted">Email</p><p className="text-sm font-medium text-textPrimary">{worker.email || 'N/A'}</p></div>
              </div>
              <div className="flex items-center gap-3">
                <MapPin size={18} className="text-textMuted" />
                <div><p className="text-xs text-textMuted">Location</p><p className="text-sm font-medium text-textPrimary">{worker.locationText}</p></div>
              </div>
              <div className="flex items-center gap-3">
                <Calendar size={18} className="text-textMuted" />
                <div><p className="text-xs text-textMuted">Experience</p><p className="text-sm font-medium text-textPrimary">{worker.experience ?? 'N/A'} years</p></div>
              </div>
              <div className="flex items-center gap-3">
                <Star size={18} className="text-textMuted" />
                <div><p className="text-xs text-textMuted">Rating</p><p className="text-sm font-medium text-textPrimary">{worker.rating} ({worker.totalJobs} jobs)</p></div>
              </div>
              <div className="flex items-center gap-3">
                <Wallet size={18} className="text-textMuted" />
                <div><p className="text-xs text-textMuted">Wallet Balance</p><p className="text-sm font-medium text-textPrimary">₹{walletBalance}</p></div>
              </div>
              <div className="flex items-center gap-3">
                <Gift size={18} className="text-textMuted" />
                <div><p className="text-xs text-textMuted">Referral Code</p><p className="text-sm font-medium text-textPrimary">{worker.referralCode || 'N/A'}</p></div>
              </div>
            </div>
            <div className="mt-4">
              <p className="text-xs text-textMuted mb-2">Pricing per Category</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(worker.categories || []).map((c) => (
                  <div key={c.name} className="flex items-center gap-3 border border-border rounded-lg p-3">
                    <IndianRupee size={18} className="text-textMuted" />
                    <div>
                      <p className="text-sm font-medium text-textPrimary">{c.name}</p>
                      <p className="text-xs text-textMuted">Base ₹{c.baseCharge ?? 0} · Hour ₹{c.minCharge ?? 0} · Day ₹{c.perDayCharge ?? 0}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-4">
              <p className="text-xs text-textMuted mb-1">Bio</p>
              <p className="text-sm text-textSecondary">{worker.bio || 'N/A'}</p>
            </div>
            <div className="mt-4">
              <p className="text-xs text-textMuted mb-2">Skills</p>
              <div className="flex flex-wrap gap-2">
                {skills.map((skill) => (
                  <span key={skill} className="px-3 py-1 bg-accentYellowSoft rounded-full text-xs font-medium text-accentAmber">{skill}</span>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-surface rounded-xl border border-border p-6">
            <h3 className="text-lg font-semibold text-textPrimary mb-4">Bookings & Jobs Done</h3>
            {bookingsLoading && <p className="text-sm text-textMuted">Loading bookings...</p>}
            {!bookingsLoading && bookings.length === 0 && (
              <p className="text-sm text-textMuted">No bookings for this worker yet.</p>
            )}
            {!bookingsLoading && bookings.length > 0 && (
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {bookings.map((b) => (
                  <Link key={b._id} to={`/bookings/${b._id}`} className="flex items-center justify-between p-3 rounded-lg bg-surfaceElevated hover:bg-border/40 transition-colors">
                    <div>
                      <p className="text-sm font-medium text-textPrimary">{b.category} · ₹{b.total}</p>
                      <p className="text-xs text-textMuted">
                        {b.isImmediate
                          ? 'Immediate'
                          : b.totalDays > 1 && b.scheduledEndDate
                            ? `${new Date(b.scheduledDate).toLocaleDateString()} → ${new Date(b.scheduledEndDate).toLocaleDateString()} (${b.totalDays}d)`
                            : b.scheduledDate ? new Date(b.scheduledDate).toLocaleDateString() : new Date(b.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <StatusBadge status={b.status} />
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="bg-surface rounded-xl border border-border p-6">
            <h3 className="text-lg font-semibold text-textPrimary mb-4">Verification Status</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {Object.entries(verification).map(([key, value]) => (
                <div key={key} className={`p-4 rounded-lg border ${value ? 'bg-green-50 border-green-200' : 'bg-red-50 border-red-200'}`}>
                  <div className="flex items-center gap-2">
                    {value ? <CheckCircle size={16} className="text-success" /> : <XCircle size={16} className="text-danger" />}
                    <span className="text-sm font-medium capitalize text-textPrimary">{key}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 pt-5 border-t border-border">
              {(() => {
                const govtDocUrl = worker.govtDocumentImage || worker.aadhaarCardImage
                return (
                  <>
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <CreditCard size={18} className="text-accentAmber" />
                        <h4 className="text-sm font-semibold text-textPrimary">Uploaded Government Document (Proof)</h4>
                      </div>
                      {govtDocUrl && (
                        <a
                          href={govtDocUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-accentAmber hover:underline"
                        >
                          View Full Image
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    {govtDocUrl ? (
                      <a href={govtDocUrl} target="_blank" rel="noopener noreferrer" className="block max-w-md rounded-lg overflow-hidden border border-border hover:opacity-95 transition-opacity">
                        <img
                          src={govtDocUrl}
                          alt={`${worker.fullName} Government Document`}
                          className="w-full h-56 object-contain bg-surfaceElevated"
                        />
                      </a>
                    ) : (
                      <p className="text-sm text-textMuted">No government document uploaded.</p>
                    )}
                  </>
                )
              })()}
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-surface rounded-xl border border-border p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-textPrimary">Wallet</h3>
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={() => openWalletModal('credit')} title="Credit Wallet">
                  <Plus size={14} className="text-success" />
                </Button>
                <Button variant="ghost" size="sm" onClick={() => openWalletModal('debit')} title="Debit Wallet">
                  <Minus size={14} className="text-danger" />
                </Button>
              </div>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-surfaceElevated">
              <div className="flex items-center gap-2">
                <Wallet size={16} className="text-green-500" />
                <span className="text-sm text-textSecondary">Available Balance</span>
              </div>
              <span className="text-lg font-bold text-textPrimary">₹{walletBalance}</span>
            </div>
          </div>

          <div className="bg-surface rounded-xl border border-border p-6">
            <h3 className="text-lg font-semibold text-textPrimary mb-4">Earnings</h3>
            <div className="space-y-4">
              <div className="flex items-center justify-between p-3 rounded-lg bg-surfaceElevated">
                <div className="flex items-center gap-2">
                  <Wallet size={16} className="text-accentAmber" />
                  <span className="text-sm text-textSecondary">Total Earnings</span>
                </div>
                <span className="text-lg font-bold text-textPrimary">₹{earnings.total.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg bg-surfaceElevated">
                <div className="flex items-center gap-2">
                  <Briefcase size={16} className="text-blue-500" />
                  <span className="text-sm text-textSecondary">This Month</span>
                </div>
                <span className="text-lg font-bold text-textPrimary">₹{earnings.thisMonth.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between p-3 rounded-lg bg-surfaceElevated">
                <div className="flex items-center gap-2">
                  <Wallet size={16} className="text-green-500" />
                  <span className="text-sm text-textSecondary">Pending</span>
                </div>
                <span className="text-lg font-bold text-textPrimary">₹{earnings.pending.toLocaleString()}</span>
              </div>
            </div>
          </div>

          <div className="bg-surface rounded-xl border border-border p-6">
            <h3 className="text-lg font-semibold text-textPrimary mb-4">Actions</h3>
            <div className="space-y-2">
              <Link to={`/workers/${id}/ratings`}><Button variant="outline" className="w-full justify-start">View Reviews & Ratings</Button></Link>
              <Link to={`/workers/${id}/earnings`}><Button variant="outline" className="w-full justify-start">Earnings History</Button></Link>
              <Link to={`/workers/tracking`}><Button variant="outline" className="w-full justify-start">Live Tracking</Button></Link>
            </div>
          </div>
        </div>
      </div>

      <Modal
        isOpen={walletModalOpen}
        onClose={() => setWalletModalOpen(false)}
        title={`${walletAction === 'credit' ? 'Credit' : 'Debit'} Wallet`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setWalletModalOpen(false)}>Cancel</Button>
            <Button onClick={confirmWalletAction} disabled={walletSaving}>
              {walletSaving ? 'Processing…' : 'Confirm'}
            </Button>
          </>
        }
      >
        <p className="text-textSecondary mb-4">
          Worker: <strong>{worker.fullName}</strong><br />
          Current Balance: <strong className="text-green-600">₹{walletBalance}</strong>
        </p>
        <Input
          label="Amount (₹)"
          type="number"
          value={walletAmount}
          onChange={(e) => setWalletAmount(e.target.value)}
          placeholder="Enter amount"
        />
        <div className="mt-3">
          <Input
            label="Description (optional)"
            type="text"
            value={walletDesc}
            onChange={(e) => setWalletDesc(e.target.value)}
            placeholder="e.g. Promotional credit"
          />
        </div>
      </Modal>
    </div>
  )
}
