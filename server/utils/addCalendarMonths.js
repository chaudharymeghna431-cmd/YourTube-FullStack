const daysInMonth = (year, month) => {
  const monthEnd = new Date(0);
  monthEnd.setUTCFullYear(year, month + 1, 0);
  return monthEnd.getUTCDate();
};

export const addCalendarMonths = (date, months) => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError("date must be a valid Date");
  }
  if (!Number.isInteger(months) || months < 0) {
    throw new RangeError("months must be a non-negative integer");
  }

  const totalMonths = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = totalMonths % 12;
  const targetDay = Math.min(
    date.getUTCDate(),
    daysInMonth(targetYear, targetMonth)
  );
  const result = new Date(date);
  result.setUTCFullYear(targetYear, targetMonth, targetDay);
  return result;
};
