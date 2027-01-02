const Wallet   = require('../models/Wallet')
const Customer = require('../models/Customer')
const Worker   = require('../models/Worker')
const { bustWorkerSessionCache } = require('../config/workersRedis')
const { sendSuccess, sendPaginated } = require('../utils/response')
const { createError } = require('../utils/error')

// ── Customer wallets — read directly from real customers DB ──────────────────
exports.getCustomerWallets = async (req, res, next) => {
  try {
    const { search = '', page = 1, limit = 20 } = req.query
    const pageNum  = parseInt(page)
    const limitNum = parseInt(limit)

    const query = {}
    if (search) {
      query.$or = [
        { fullName: { $regex: search, $options: 'i' } },
        { phone:    { $regex: search, $options: 'i' } },
        { email:    { $regex: search, $options: 'i' } },
      ]
    }

    const total     = await Customer.countDocuments(query)
    const customers = await Customer.find(query)
      .select('fullName phone email walletBalance status')
      .sort({ walletBalance: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean()

    // Map to the same shape CustomerWallets.jsx expects
    const data = customers.map((c) => ({
      _id:        c._id,
      ownerId:    c._id,
      ownerName:  c.fullName || c.email || 'Unknown',
      ownerPhone: c.phone || '',
      ownerType:  'customer',
      balance:    c.walletBalance ?? 0,
      totalCredit: 0,   // not tracked per-customer; use Wallet doc if needed
      totalDebit:  0,
    }))

    sendPaginated(res, data, total, pageNum, limitNum)
  } catch (err) {
    next(err)
  }
}

// ── Worker wallets — read directly from real workers DB ──────────────────────
exports.getWorkerWallets = async (req, res, next) => {
  try {
    const { search = '', page = 1, limit = 20 } = req.query
    const pageNum  = parseInt(page)
    const limitNum = parseInt(limit)

    const query = {}
    if (search) {
      query.$or = [
        { fullName: { $regex: search, $options: 'i' } },
        { phone:    { $regex: search, $options: 'i' } },
        { labourId: { $regex: search, $options: 'i' } },
        { email:    { $regex: search, $options: 'i' } },
      ]
    }

    const total   = await Worker.countDocuments(query)
    const workers = await Worker.find(query)
      .select('fullName phone email labourId walletBalance status')
      .sort({ walletBalance: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean()

    const data = workers.map((w) => ({
      _id:         w._id,
      ownerId:     w._id,
      ownerName:   w.fullName || w.email || 'Unknown',
      ownerPhone:  w.phone || '',
      labourId:    w.labourId || '',
      ownerType:   'worker',
      balance:     w.walletBalance ?? 0,
      totalCredit: 0,
      totalDebit:  0,
    }))

    sendPaginated(res, data, total, pageNum, limitNum)
  } catch (err) {
    next(err)
  }
}

// ── Vendor / BP wallets — read from Wallet collection ────────────────────────
const getWallets = (ownerType) => async (req, res, next) => {
  try {
    const { search = '', page = 1, limit = 20 } = req.query
    const query = { ownerType }
    if (search) query.ownerName = { $regex: search, $options: 'i' }

    const total = await Wallet.countDocuments(query)
    const wallets = await Wallet.find(query).sort({ balance: -1 }).skip((page - 1) * limit).limit(parseInt(limit))
    sendPaginated(res, wallets, total, page, limit)
  } catch (err) {
    next(err)
  }
}

exports.getVendorWallets = getWallets('vendor')
exports.getBPWallets = getWallets('business_partner')

exports.creditWallet = async (req, res, next) => {
  try {
    const { amount, description } = req.body
    if (!amount || amount <= 0) return next(createError(400, 'Valid amount is required.'))

    // Try Wallet collection first (workers, vendors, BPs)
    let wallet = await Wallet.findByIdAndUpdate(req.params.id, {
      $inc: { balance: amount, totalCredit: amount },
      $push: { transactions: { type: 'credit', amount, description: description || 'Admin credit' } },
    }, { new: true })

    if (wallet) {
      // Wallet doc found — also sync Customer if ownerType is customer
      if (wallet.ownerType === 'customer') {
        await Customer.findByIdAndUpdate(wallet.ownerId, { $inc: { walletBalance: amount } })
      }
      req.auditTarget = `Wallet - ${wallet.ownerName}`
      req.auditDetails = `Credited ₹${amount}: ${description}`
      return sendSuccess(res, 200, 'Wallet credited', { wallet })
    }

    // No Wallet doc → try Customer _id, then Worker _id
    const customer = await Customer.findByIdAndUpdate(
      req.params.id,
      { $inc: { walletBalance: amount } },
      { new: true }
    ).select('fullName phone walletBalance')
    if (customer) {
      req.auditTarget = `Customer Wallet - ${customer.fullName}`
      req.auditDetails = `Credited ₹${amount}: ${description}`
      return sendSuccess(res, 200, 'Wallet credited', {
        wallet: {
          _id: customer._id,
          ownerId: customer._id,
          ownerName: customer.fullName,
          ownerType: 'customer',
          balance: customer.walletBalance,
        },
      })
    }

    const worker = await Worker.findByIdAndUpdate(
      req.params.id,
      { $inc: { walletBalance: amount } },
      { new: true }
    ).select('fullName phone labourId walletBalance categories')
    if (!worker) return next(createError(404, 'Wallet owner not found.'))

    await bustWorkerSessionCache(worker._id, (worker.categories || []).map((c) => c.name))

    req.auditTarget = `Worker Wallet - ${worker.fullName}`
    req.auditDetails = `Credited ₹${amount}: ${description}`
    sendSuccess(res, 200, 'Wallet credited', {
      wallet: {
        _id: worker._id,
        ownerId: worker._id,
        ownerName: worker.fullName,
        ownerPhone: worker.phone,
        labourId: worker.labourId,
        ownerType: 'worker',
        balance: worker.walletBalance,
      },
    })
  } catch (err) {
    next(err)
  }
}

exports.debitWallet = async (req, res, next) => {
  try {
    const { amount, description } = req.body
    if (!amount || amount <= 0) return next(createError(400, 'Valid amount is required.'))

    // Try Wallet collection first (workers, vendors, BPs)
    const existingWallet = await Wallet.findById(req.params.id)

    if (existingWallet) {
      const updatedWallet = await Wallet.findOneAndUpdate(
        { _id: req.params.id, balance: { $gte: amount } },
        {
          $inc: { balance: -amount, totalDebit: amount },
          $push: { transactions: { type: 'debit', amount, description: description || 'Admin debit' } }
        },
        { new: true }
      )
      if (!updatedWallet) {
        return next(createError(400, 'Insufficient wallet balance.'))
      }

      if (updatedWallet.ownerType === 'customer') {
        await Customer.findByIdAndUpdate(updatedWallet.ownerId, { $inc: { walletBalance: -amount } })
      }

      req.auditTarget = `Wallet - ${updatedWallet.ownerName}`
      req.auditDetails = `Debited ₹${amount}: ${description}`
      return sendSuccess(res, 200, 'Wallet debited', { wallet: updatedWallet })
    }

    // No Wallet doc → try Customer _id, then Worker _id
    const customerExists = await Customer.exists({ _id: req.params.id })
    if (customerExists) {
      const updatedCustomer = await Customer.findOneAndUpdate(
        { _id: req.params.id, walletBalance: { $gte: amount } },
        { $inc: { walletBalance: -amount } },
        { new: true }
      ).select('fullName phone walletBalance')

      if (!updatedCustomer) {
        return next(createError(400, 'Insufficient wallet balance.'))
      }

      req.auditTarget = `Customer Wallet - ${updatedCustomer.fullName}`
      req.auditDetails = `Debited ₹${amount}: ${description}`
      return sendSuccess(res, 200, 'Wallet debited', {
        wallet: {
          _id: updatedCustomer._id,
          ownerId: updatedCustomer._id,
          ownerName: updatedCustomer.fullName,
          ownerType: 'customer',
          balance: updatedCustomer.walletBalance,
        },
      })
    }

    const workerExists = await Worker.exists({ _id: req.params.id })
    if (!workerExists) return next(createError(404, 'Wallet owner not found.'))

    const updatedWorker = await Worker.findOneAndUpdate(
      { _id: req.params.id, walletBalance: { $gte: amount } },
      { $inc: { walletBalance: -amount } },
      { new: true }
    ).select('fullName phone labourId walletBalance categories')

    if (!updatedWorker) {
      return next(createError(400, 'Insufficient wallet balance.'))
    }

    await bustWorkerSessionCache(updatedWorker._id, (updatedWorker.categories || []).map((c) => c.name))

    req.auditTarget = `Worker Wallet - ${updatedWorker.fullName}`
    req.auditDetails = `Debited ₹${amount}: ${description}`
    sendSuccess(res, 200, 'Wallet debited', {
      wallet: {
        _id: updatedWorker._id,
        ownerId: updatedWorker._id,
        ownerName: updatedWorker.fullName,
        ownerPhone: updatedWorker.phone,
        labourId: updatedWorker.labourId,
        ownerType: 'worker',
        balance: updatedWorker.walletBalance,
      },
    })
  } catch (err) {
    next(err)
  }
}
