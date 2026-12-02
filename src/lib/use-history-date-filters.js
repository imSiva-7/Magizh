"use client";

import { useCallback, useRef, useState } from "react";
import { getPreviousMonthRange, getTodayDate } from "./india-date.mjs";

export function useHistoryDateFilters(startKey = "startDate", endKey = "endDate") {
  const [filters, updateFilters] = useState(() => {
    const today = getTodayDate();
    return { [startKey]: `${today.slice(0, 7)}-01`, [endKey]: today };
  });
  const initialRange = useRef(true);
  const endDate = filters[endKey];

  const setFilters = useCallback(next => {
    initialRange.current = false;
    updateFilters(next);
  }, []);

  const checkInitialRange = useCallback((hasRecords, request) => {
    if (!initialRange.current || request.signal.aborted) return false;
    initialRange.current = false;
    if (hasRecords) return false;

    const previous = getPreviousMonthRange(endDate);
    updateFilters({ [startKey]: previous.startDate, [endKey]: previous.endDate });
    request.abort();
    return true;
  }, [startKey, endKey, endDate]);

  return { filters, setFilters, checkInitialRange };
}
