// Display only. All money maths happens on the backend in integer paise.
export const formatPaise = (paise = 0) => {
  const value = Math.abs(Math.trunc(Number(paise) || 0));
  const rupees = Math.floor(value / 100).toLocaleString('en-IN');
  return `${paise < 0 ? '-' : ''}₹${rupees}.${String(value % 100).padStart(2, '0')}`;
};
