import { useCallback, useEffect, useMemo, useState } from 'react'
import { GoogleLogin, googleLogout } from '@react-oauth/google'
import './App.css'

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
const APPS_SCRIPT_URL = (import.meta.env.VITE_APPS_SCRIPT_URL || '').trim()

const MISSING_APPS_SCRIPT_MSG =
  '.env 파일의 VITE_APPS_SCRIPT_URL 값이 비어 있습니다. Apps Script 웹 앱 URL을 입력한 뒤 개발 서버를 재시작해 주세요.'

const VOTE_STRATEGIES = [
  { value: '시초가 매도', label: '시초가 매도', desc: '상장 직후 시초가 부근에서 빠르게 수익 실현' },
  { value: '장중 보유', label: '장중 보유', desc: '상장 당일 장중 흐름을 보며 분할 또는 고점 매도' },
  { value: '장기 보유', label: '장기 보유', desc: '상장일 이후 중장기 기업 가치 상승 기대' },
]

const DAILY_PERSONAL_AI_LIMIT = 2
const POST_LISTING_RETENTION_DAYS = 7
const MS_PER_DAY = 86_400_000

function buildActionUrl(baseUrl, params = {}) {
  const url = new URL(baseUrl)
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, String(value))
    }
  })
  return url.toString()
}

function parseNumeric(value) {
  if (value === null || value === undefined || value === '') {
    return null
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }
  const cleaned = String(value).replace(/,/g, '').replace(/원$/u, '').replace(/%$/u, '').trim()
  if (cleaned === '') {
    return null
  }
  const num = Number(cleaned)
  return Number.isFinite(num) ? num : null
}

function formatOfferPrice(value) {
  if (value === null || value === undefined || value === '') {
    return '-'
  }
  const num = parseNumeric(value)
  if (num !== null) {
    return `${num.toLocaleString('ko-KR')}원`
  }
  return String(value).trim()
}

function formatProfitRate(value) {
  const num = parseNumeric(value)
  if (num === null) {
    return '-'
  }
  const sign = num > 0 ? '+' : ''
  return `${sign}${num.toFixed(2)}%`
}

function formatListingDate(value) {
  if (value === null || value === undefined || value === '') {
    return '-'
  }
  const text = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return text
  }
  const parsed = new Date(text)
  if (Number.isNaN(parsed.getTime())) {
    return text
  }
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(parsed)
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  return year && month && day ? `${year}-${month}-${day}` : text
}

function getTodayKst() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  return year && month && day ? `${year}-${month}-${day}` : ''
}


function getDartCalendarLinks(todayYmd) {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(todayYmd || '')
  const now = new Date()
  const year = match ? Number(match[1]) : now.getFullYear()
  const month = match ? Number(match[2]) : now.getMonth() + 1
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  return {
    currentLabel: `DART 청약달력 (${month}월)`,
    currentUrl: `https://dart.fss.or.kr/dsac008/main.do?year=${year}&month=${month}`,
    nextLabel: `다음 달 청약달력 (${nextMonth}월)`,
    nextUrl: `https://dart.fss.or.kr/dsac008/main.do?year=${nextYear}&month=${nextMonth}`,
    kindUrl: 'https://kind.krx.co.kr',
  }
}

function getDartViewerUrl(rceptNo) {
  const cleaned = String(rceptNo || '').trim()
  if (!/^\d{14}$/.test(cleaned)) {
    return ''
  }
  return `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${encodeURIComponent(cleaned)}`
}

function parseYmdToUtcMs(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return null
  }
  const [year, month, day] = ymd.split('-').map(Number)
  const utcMs = Date.UTC(year, month - 1, day)
  const check = new Date(utcMs)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null
  }
  return utcMs
}

function classifyIpoByDate(listingDateValue, todayYmd, syncStatusValue) {
  const normalizedSync = String(syncStatusValue || '').trim().toUpperCase()
  const formatted = formatListingDate(listingDateValue)
  const dateStr = formatted === '-' ? '' : formatted

  if (normalizedSync === 'WITHDRAWN') {
    return {
      dateStr,
      diffDays: null,
      status: 'withdrawn',
      statusLabel: '공모철회',
      dDayLabel: '',
      sortGroup: 5,
      isHiddenByDefault: true,
    }
  }
  const listingUtcMs = parseYmdToUtcMs(dateStr)
  const todayUtcMs = parseYmdToUtcMs(todayYmd)

  if (listingUtcMs === null || todayUtcMs === null) {
    return {
      dateStr,
      diffDays: null,
      status: 'tbd',
      statusLabel: '일정미정',
      dDayLabel: '',
      sortGroup: 3,
      isHiddenByDefault: false,
    }
  }

  const diffDays = Math.round((listingUtcMs - todayUtcMs) / MS_PER_DAY)

  if (diffDays === 0) {
    return {
      dateStr,
      diffDays,
      status: 'today',
      statusLabel: '상장당일',
      dDayLabel: 'D-Day',
      sortGroup: 0,
      isHiddenByDefault: false,
    }
  }

  if (diffDays > 0) {
    return {
      dateStr,
      diffDays,
      status: 'upcoming',
      statusLabel: '상장예정',
      dDayLabel: `D-${diffDays}`,
      sortGroup: 1,
      isHiddenByDefault: false,
    }
  }

  if (diffDays >= -POST_LISTING_RETENTION_DAYS) {
    return {
      dateStr,
      diffDays,
      status: 'grace',
      statusLabel: '최근상장',
      dDayLabel: `D+${Math.abs(diffDays)}`,
      sortGroup: 2,
      isHiddenByDefault: false,
    }
  }

  return {
    dateStr,
    diffDays,
    status: 'completed',
    statusLabel: '상장완료',
    dDayLabel: `D+${Math.abs(diffDays)}`,
    sortGroup: 4,
    isHiddenByDefault: true,
  }
}

function formatDateTimeKst(value) {
  if (value === null || value === undefined || value === '') {
    return '-'
  }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return String(value)
  }
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(parsed)
  const get = (type) => parts.find((part) => part.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
}

function maskEmail(email) {
  if (!email) return '익명'
  const text = String(email).trim()
  const atIndex = text.indexOf('@')
  if (atIndex <= 2) {
    return `${text.slice(0, 1)}***`
  }
  return `${text.slice(0, 2)}***${text.slice(atIndex)}`
}

function getInitials(user) {
  const source = (user?.name || user?.email || '?').trim()
  return source.slice(0, 1).toUpperCase()
}

function getIpoKey(ipo, fallbackIndex = 0) {
  if (ipo?.ipo_id !== undefined && ipo?.ipo_id !== null && String(ipo.ipo_id).trim() !== '') {
    return String(ipo.ipo_id).trim()
  }
  if (ipo?.stock_name) {
    return String(ipo.stock_name).trim()
  }
  return `IPO_${fallbackIndex + 1}`
}

function extractArrayPayload(payload, fallbackMessage) {
  if (Array.isArray(payload)) {
    return { items: payload, error: null }
  }
  if (payload && typeof payload === 'object') {
    if (payload.status && payload.status !== 'ok') {
      return {
        items: [],
        error: payload.message || payload.error || fallbackMessage,
      }
    }
    const list = payload.data ?? payload.ipos ?? payload.items
    if (Array.isArray(list)) {
      return { items: list, error: null }
    }
  }
  return {
    items: [],
    error: '서버 응답 형식이 올바르지 않습니다. { status: "ok", data: [...] } 구조를 확인해 주세요.',
  }
}

async function getApi(params, signal) {
  const response = await fetch(buildActionUrl(APPS_SCRIPT_URL, params), {
    method: 'GET',
    signal,
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} 오류가 발생했습니다.`)
  }
  return response.json()
}

async function postApi(payload) {
  const response = await fetch(APPS_SCRIPT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify(payload),
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} 오류가 발생했습니다.`)
  }
  return response.json()
}

function App() {
  const [activeTab, setActiveTab] = useState('ipos')

  // 공모주 목록 상태
  const [ipos, setIpos] = useState([])
  const [iposLoading, setIposLoading] = useState(Boolean(APPS_SCRIPT_URL))
  const [iposError, setIposError] = useState(APPS_SCRIPT_URL ? '' : MISSING_APPS_SCRIPT_MSG)
  const [ipoFilter, setIpoFilter] = useState('active')
  const [todayKst, setTodayKst] = useState(() => getTodayKst())
  const [lastDartSync, setLastDartSync] = useState(null)

  // 로그인 상태
  const [user, setUser] = useState(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [authStatus, setAuthStatus] = useState(null)

  // 개인 매매 복기 상태 (조회 / 추가 / 수정 / 삭제)
  const [logs, setLogs] = useState([])
  const [logsLoading, setLogsLoading] = useState(false)
  const [logsError, setLogsError] = useState('')
  const [logSubmitLoading, setLogSubmitLoading] = useState(false)
  const [logStatus, setLogStatus] = useState(null)
  const [logForm, setLogForm] = useState({
    ipo_id: '',
    buy_qty: '',
    sell_price: '',
    profit_rate: '',
    memo: '',
  })
  const [profitManual, setProfitManual] = useState(false)

  const [editingLogId, setEditingLogId] = useState(null)
  const [editForm, setEditForm] = useState({
    ipo_id: '',
    stock_name: '',
    buy_qty: '',
    sell_price: '',
    profit_rate: '',
    memo: '',
  })
  const [editProfitManual, setEditProfitManual] = useState(true)
  const [editSubmitLoading, setEditSubmitLoading] = useState(false)
  const [deletingLogId, setDeletingLogId] = useState('')
  const [logListStatus, setLogListStatus] = useState(null)

  // 투표 및 한줄 평 상태
  const [votes, setVotes] = useState([])
  const [votesLoading, setVotesLoading] = useState(Boolean(APPS_SCRIPT_URL))
  const [votesError, setVotesError] = useState('')
  const [selectedVoteIpoId, setSelectedVoteIpoId] = useState('')
  const [voteSubmitLoading, setVoteSubmitLoading] = useState(false)
  const [voteStatus, setVoteStatus] = useState(null)
  const [likingVoteId, setLikingVoteId] = useState('')
  const [voteForm, setVoteForm] = useState({
    strategy: VOTE_STRATEGIES[0].value,
    comment: '',
  })

  // Gemini AI 분석 및 투자 심리 요약 상태
  const [personalReports, setPersonalReports] = useState([])
  const [stockReports, setStockReports] = useState([])
  const [aiQuota, setAiQuota] = useState({
    used_today: 0,
    daily_limit: DAILY_PERSONAL_AI_LIMIT,
    remaining_today: DAILY_PERSONAL_AI_LIMIT,
    date_kst: '',
  })
  const [aiReportsLoading, setAiReportsLoading] = useState(false)
  const [aiAnalyzeLoading, setAiAnalyzeLoading] = useState(false)
  const [aiAnalyzeStatus, setAiAnalyzeStatus] = useState(null)
  const [aiSummaryLoading, setAiSummaryLoading] = useState(false)
  const [aiSummaryStatus, setAiSummaryStatus] = useState(null)

  const ipoMap = useMemo(() => {
    const map = new Map()
    ipos.forEach((ipo, index) => {
      map.set(getIpoKey(ipo, index), ipo)
    })
    return map
  }, [ipos])

  // KST 오늘 날짜 기준 상장 상태 분류 및 정렬 (상장 후 7일까지 기본 노출, 이후 상장완료 숨김)
  const { sortedActiveIpos, sortedCompletedIpos, sortedAllIpos } = useMemo(() => {
    const entries = ipos.map((ipo, index) => {
      const key = getIpoKey(ipo, index)
      const meta = classifyIpoByDate(ipo?.listing_date, todayKst, ipo?.sync_status)
      return { key, ipo, index, ...meta }
    })

    const active = entries
      .filter((item) => !item.isHiddenByDefault)
      .sort((a, b) => {
        if (a.sortGroup !== b.sortGroup) return a.sortGroup - b.sortGroup
        if (a.sortGroup === 1) return a.diffDays - b.diffDays // 상장예정: 가까운 날짜순
        if (a.sortGroup === 2) return b.diffDays - a.diffDays // 최근상장(D+1~D+7): 최신순
        return String(a.ipo?.stock_name || a.key).localeCompare(
          String(b.ipo?.stock_name || b.key),
          'ko',
        )
      })

    const completed = entries
      .filter((item) => item.isHiddenByDefault)
      .sort((a, b) => {
        if (a.diffDays !== b.diffDays) return b.diffDays - a.diffDays // 최근 상장완료순
        return String(a.ipo?.stock_name || a.key).localeCompare(
          String(b.ipo?.stock_name || b.key),
          'ko',
        )
      })

    return {
      sortedActiveIpos: active,
      sortedCompletedIpos: completed,
      sortedAllIpos: [...active, ...completed],
    }
  }, [ipos, todayKst])

  const displayedIpos = useMemo(() => {
    if (ipoFilter === 'completed') return sortedCompletedIpos
    if (ipoFilter === 'all') return sortedAllIpos
    return sortedActiveIpos
  }, [ipoFilter, sortedActiveIpos, sortedCompletedIpos, sortedAllIpos])

  const dartCalendarLinks = useMemo(() => getDartCalendarLinks(todayKst), [todayKst])

  // 자정 경과 후 탭 복귀 시 KST 날짜 자동 갱신
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        const latestToday = getTodayKst()
        setTodayKst((prev) => (prev === latestToday ? prev : latestToday))
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [])

  // 공모주 목록 + 전체 투표 조회
  const fetchIpos = useCallback(async () => {
    if (!APPS_SCRIPT_URL) {
      setIpos([])
      setIposError(MISSING_APPS_SCRIPT_MSG)
      return
    }
    setTodayKst(getTodayKst())
    setIposLoading(true)
    setIposError('')
    try {
      const data = await getApi({ action: 'getIpos' })
      const { items, error } = extractArrayPayload(data, '공모주 목록을 불러오지 못했습니다.')
      if (error) {
        setIpos([])
        setIposError(error)
      } else {
        setIpos(items)
        if (data && typeof data === 'object' && data.last_sync !== undefined) {
          setLastDartSync(data.last_sync)
        }
      }
    } catch (err) {
      setIpos([])
      setIposError(
        err instanceof Error
          ? `공모주 목록 조회 실패: ${err.message}`
          : '공모주 목록 조회 중 알 수 없는 오류가 발생했습니다.',
      )
    } finally {
      setIposLoading(false)
    }
  }, [])

  const fetchVotes = useCallback(
    async (emailOverride) => {
      if (!APPS_SCRIPT_URL) {
        setVotes([])
        setVotesError(MISSING_APPS_SCRIPT_MSG)
        return
      }
      setVotesLoading(true)
      setVotesError('')
      try {
        const targetEmail =
          typeof emailOverride === 'string' ? emailOverride : user?.email || ''
        const params = targetEmail
          ? { action: 'getVotes', email: targetEmail }
          : { action: 'getVotes' }
        const data = await getApi(params)
        const { items, error } = extractArrayPayload(data, '투표 목록을 불러오지 못했습니다.')
        if (error) {
          setVotes([])
          setVotesError(error)
        } else {
          setVotes(items)
        }
      } catch (err) {
        setVotes([])
        setVotesError(
          err instanceof Error
            ? `투표 목록 조회 실패: ${err.message}`
            : '투표 목록 조회 중 알 수 없는 오류가 발생했습니다.',
        )
      } finally {
        setVotesLoading(false)
      }
    },
    [user?.email],
  )

  const fetchLogs = useCallback(async (email) => {
    if (!APPS_SCRIPT_URL || !email) {
      setLogs([])
      return
    }
    setLogsLoading(true)
    setLogsError('')
    try {
      const data = await getApi({ action: 'getLogs', email })
      const { items, error } = extractArrayPayload(data, '매매 복기 기록을 불러오지 못했습니다.')
      if (error) {
        setLogs([])
        setLogsError(error)
      } else {
        setLogs(items)
      }
    } catch (err) {
      setLogs([])
      setLogsError(
        err instanceof Error
          ? `매매 복기 조회 실패: ${err.message}`
          : '매매 복기 조회 중 알 수 없는 오류가 발생했습니다.',
      )
    } finally {
      setLogsLoading(false)
    }
  }, [])

  const fetchAiReports = useCallback(
    async (emailOverride) => {
      if (!APPS_SCRIPT_URL) {
        return
      }
      setAiReportsLoading(true)
      try {
        const targetEmail =
          typeof emailOverride === 'string' ? emailOverride : user?.email || ''
        const params = targetEmail
          ? { action: 'getAiReports', email: targetEmail }
          : { action: 'getAiReports' }
        const data = await getApi(params)
        if (data?.status === 'ok') {
          if (Array.isArray(data.personal_reports)) {
            setPersonalReports(data.personal_reports)
          }
          if (Array.isArray(data.stock_reports)) {
            setStockReports(data.stock_reports)
          }
          if (data.quota) {
            setAiQuota({
              used_today: Number(data.quota.used_today) || 0,
              daily_limit: Number(data.quota.daily_limit) || DAILY_PERSONAL_AI_LIMIT,
              remaining_today:
                data.quota.remaining_today !== undefined
                  ? Number(data.quota.remaining_today)
                  : DAILY_PERSONAL_AI_LIMIT,
              date_kst: data.quota.date_kst || '',
            })
          }
        }
      } catch {
        // 초기 AI 리포트 조회 실패는 기존 핵심 화면을 차단하지 않음
      } finally {
        setAiReportsLoading(false)
      }
    },
    [user?.email],
  )

  useEffect(() => {
    if (!APPS_SCRIPT_URL) {
      setIposLoading(false)
      setVotesLoading(false)
      return undefined
    }
    const controller = new AbortController()

    getApi({ action: 'getIpos' }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        const { items, error } = extractArrayPayload(data, '공모주 목록을 불러오지 못했습니다.')
        if (error) {
          setIpos([])
          setIposError(error)
        } else {
          setIpos(items)
          setIposError('')
          if (data && typeof data === 'object' && data.last_sync !== undefined) {
            setLastDartSync(data.last_sync)
          }
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setIpos([])
        setIposError(
          err instanceof Error
            ? `공모주 목록 조회 실패: ${err.message}`
            : '공모주 목록 조회 중 알 수 없는 오류가 발생했습니다.',
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIposLoading(false)
        }
      })

    getApi({ action: 'getVotes' }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        const { items, error } = extractArrayPayload(data, '투표 목록을 불러오지 못했습니다.')
        if (error) {
          setVotes([])
          setVotesError(error)
        } else {
          setVotes(items)
          setVotesError('')
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setVotes([])
        setVotesError(
          err instanceof Error
            ? `투표 목록 조회 실패: ${err.message}`
            : '투표 목록 조회 중 알 수 없는 오류가 발생했습니다.',
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setVotesLoading(false)
        }
      })

    getApi({ action: 'getAiReports' }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        if (data?.status === 'ok' && Array.isArray(data.stock_reports)) {
          setStockReports(data.stock_reports)
        }
      })
      .catch(() => {})

    return () => controller.abort()
  }, [])

  // 공모주 목록 로드 시 기본 선택 종목 설정 (진행·최근상장 종목 우선)
  useEffect(() => {
    if (sortedAllIpos.length === 0) return
    const firstKey = sortedAllIpos[0].key
    setLogForm((prev) => (prev.ipo_id ? prev : { ...prev, ipo_id: firstKey }))
    setSelectedVoteIpoId((prev) => (prev ? prev : firstKey))
  }, [sortedAllIpos])

  // 로그인 상태 변경 시 개인 매매 복기, 공감 상태 및 AI 리포트·할당량 조회
  useEffect(() => {
    if (user?.email) {
      fetchLogs(user.email)
      fetchVotes(user.email)
      fetchAiReports(user.email)
    } else {
      setLogs([])
      setLogsError('')
      setPersonalReports([])
      setAiQuota({
        used_today: 0,
        daily_limit: DAILY_PERSONAL_AI_LIMIT,
        remaining_today: DAILY_PERSONAL_AI_LIMIT,
        date_kst: '',
      })
      setAiAnalyzeStatus(null)
      setAiSummaryStatus(null)
      setVotes((prev) => prev.map((item) => ({ ...item, liked_by_me: false })))
    }
  }, [user?.email, fetchLogs, fetchVotes, fetchAiReports])

  // 추가 폼: 선택 종목 공모가 대비 수익률 자동 계산
  const selectedLogIpo = ipoMap.get(logForm.ipo_id) || null
  const selectedLogOfferPrice = parseNumeric(selectedLogIpo?.offer_price)

  useEffect(() => {
    if (profitManual) return
    const sellPrice = parseNumeric(logForm.sell_price)
    if (selectedLogOfferPrice && selectedLogOfferPrice > 0 && sellPrice !== null) {
      const rate = ((sellPrice - selectedLogOfferPrice) / selectedLogOfferPrice) * 100
      setLogForm((prev) => ({ ...prev, profit_rate: rate.toFixed(2) }))
    }
  }, [logForm.sell_price, selectedLogOfferPrice, profitManual])

  // 수정 폼: 종목 또는 매도가 변경 시 수익률 자동 계산
  const selectedEditIpo = ipoMap.get(editForm.ipo_id) || null
  const selectedEditOfferPrice = parseNumeric(selectedEditIpo?.offer_price)

  useEffect(() => {
    if (!editingLogId || editProfitManual) return
    const sellPrice = parseNumeric(editForm.sell_price)
    if (selectedEditOfferPrice && selectedEditOfferPrice > 0 && sellPrice !== null) {
      const rate = ((sellPrice - selectedEditOfferPrice) / selectedEditOfferPrice) * 100
      setEditForm((prev) => ({ ...prev, profit_rate: rate.toFixed(2) }))
    }
  }, [editingLogId, editForm.sell_price, selectedEditOfferPrice, editProfitManual])

  const handleGoogleSuccess = async (credentialResponse) => {
    const idToken = credentialResponse?.credential
    if (!idToken) {
      setAuthStatus({
        type: 'error',
        message: 'Google 로그인 응답에 ID 토큰(credential)이 포함되지 않았습니다.',
      })
      return
    }
    if (!APPS_SCRIPT_URL) {
      setAuthStatus({
        type: 'error',
        message: 'VITE_APPS_SCRIPT_URL이 설정되지 않아 백엔드 로그인 요청을 보낼 수 없습니다.',
      })
      return
    }

    setAuthLoading(true)
    setAuthStatus({
      type: 'info',
      message: 'Apps Script 백엔드에서 Google ID 토큰을 검증하고 있습니다...',
    })

    try {
      const data = await postApi({
        action: 'login',
        id_token: idToken,
      })

      if (data?.status === 'ok' && data?.user) {
        setUser(data.user)
        setAuthStatus({
          type: 'success',
          message: '로그인 및 백엔드 토큰 검증이 완료되었습니다.',
        })
      } else {
        setUser(null)
        setAuthStatus({
          type: 'error',
          message:
            data?.message ||
            data?.error ||
            `로그인 검증에 실패했습니다. (status: ${data?.status ?? 'unknown'})`,
        })
      }
    } catch (err) {
      setUser(null)
      setAuthStatus({
        type: 'error',
        message:
          err instanceof Error
            ? `백엔드 로그인 요청 실패: ${err.message}`
            : '백엔드 로그인 요청 중 알 수 없는 오류가 발생했습니다.',
      })
    } finally {
      setAuthLoading(false)
    }
  }

  const handleGoogleError = () => {
    setAuthStatus({
      type: 'error',
      message:
        'Google 로그인에 실패했습니다. 승인된 JavaScript 원본(Origin)과 Client ID 설정을 확인해 주세요.',
    })
  }

  const handleLogout = () => {
    googleLogout()
    setUser(null)
    setLogs([])
    setLogStatus(null)
    setLogListStatus(null)
    setEditingLogId(null)
    setVoteStatus(null)
    setAiAnalyzeStatus(null)
    setAiSummaryStatus(null)
    setPersonalReports([])
    setAuthStatus({
      type: 'info',
      message: '로그아웃되었습니다.',
    })
  }

  const handleJumpToLog = (ipoKey) => {
    setLogForm((prev) => ({
      ...prev,
      ipo_id: ipoKey,
      sell_price: '',
      profit_rate: '',
    }))
    setProfitManual(false)
    setLogStatus(null)
    setActiveTab('logs')
  }

  const handleJumpToVote = (ipoKey) => {
    setSelectedVoteIpoId(ipoKey)
    setVoteStatus(null)
    setActiveTab('votes')
  }

  // 매매 복기 추가 (Create)
  const handleSubmitLog = async (event) => {
    event.preventDefault()
    if (!user?.email) {
      setLogStatus({ type: 'error', message: '매매 복기를 저장하려면 먼저 Google 로그인을 완료해 주세요.' })
      return
    }
    if (!selectedLogIpo) {
      setLogStatus({ type: 'error', message: '공모주 종목을 선택해 주세요.' })
      return
    }

    const buyQty = parseNumeric(logForm.buy_qty)
    const sellPrice = parseNumeric(logForm.sell_price)
    const profitRate = parseNumeric(logForm.profit_rate)

    if (buyQty === null || buyQty <= 0) {
      setLogStatus({ type: 'error', message: '배정 수량은 1 이상의 숫자로 입력해 주세요.' })
      return
    }
    if (sellPrice === null || sellPrice < 0) {
      setLogStatus({ type: 'error', message: '매도가는 0 이상의 숫자로 입력해 주세요.' })
      return
    }

    setLogSubmitLoading(true)
    setLogStatus({ type: 'info', message: '매매 복기 기록을 저장하는 중입니다...' })

    try {
      const data = await postApi({
        action: 'addLog',
        user_email: user.email,
        ipo_id: logForm.ipo_id,
        stock_name: selectedLogIpo.stock_name || logForm.ipo_id,
        buy_qty: buyQty,
        sell_price: sellPrice,
        profit_rate: profitRate ?? 0,
        memo: logForm.memo.trim(),
      })

      if (data?.status === 'ok') {
        setLogStatus({
          type: 'success',
          message: `매매 복기가 저장되었습니다. (기록 ID: ${data.log_id || '-'})`,
        })
        setLogForm((prev) => ({
          ...prev,
          buy_qty: '',
          sell_price: '',
          profit_rate: '',
          memo: '',
        }))
        setProfitManual(false)
        await fetchLogs(user.email)
      } else {
        setLogStatus({
          type: 'error',
          message: data?.message || '매매 복기 저장에 실패했습니다.',
        })
      }
    } catch (err) {
      setLogStatus({
        type: 'error',
        message:
          err instanceof Error
            ? `매매 복기 저장 실패: ${err.message}`
            : '매매 복기 저장 중 오류가 발생했습니다.',
      })
    } finally {
      setLogSubmitLoading(false)
    }
  }

  // 매매 복기 수정 시작
  const handleStartEditLog = (log) => {
    if (!log?.log_id) return
    const ipoIdStr = String(log.ipo_id ?? '').trim()
    setEditingLogId(log.log_id)
    setEditForm({
      ipo_id: ipoIdStr,
      stock_name: log.stock_name || ipoMap.get(ipoIdStr)?.stock_name || ipoIdStr,
      buy_qty: String(log.buy_qty ?? log.qty ?? ''),
      sell_price: String(log.sell_price ?? ''),
      profit_rate: String(log.profit_rate ?? ''),
      memo: String(log.memo ?? ''),
    })
    setEditProfitManual(true)
    setLogListStatus(null)
  }

  const handleCancelEditLog = () => {
    setEditingLogId(null)
    setEditProfitManual(true)
  }

  // 매매 복기 수정 저장 (Update)
  const handleUpdateLog = async (event) => {
    event.preventDefault()
    if (!user?.email || !editingLogId) return

    const buyQty = parseNumeric(editForm.buy_qty)
    const sellPrice = parseNumeric(editForm.sell_price)
    const profitRate = parseNumeric(editForm.profit_rate)

    if (buyQty === null || buyQty <= 0) {
      setLogListStatus({ type: 'error', message: '배정 수량은 1 이상의 숫자로 입력해 주세요.' })
      return
    }
    if (sellPrice === null || sellPrice < 0) {
      setLogListStatus({ type: 'error', message: '매도가는 0 이상의 숫자로 입력해 주세요.' })
      return
    }

    const matchedIpo = ipoMap.get(editForm.ipo_id)
    const stockName = matchedIpo?.stock_name || editForm.stock_name || editForm.ipo_id

    setEditSubmitLoading(true)
    setLogListStatus({ type: 'info', message: '매매 복기 기록을 수정하는 중입니다...' })

    try {
      const data = await postApi({
        action: 'updateLog',
        log_id: editingLogId,
        user_email: user.email,
        ipo_id: editForm.ipo_id,
        stock_name: stockName,
        buy_qty: buyQty,
        sell_price: sellPrice,
        profit_rate: profitRate ?? 0,
        memo: editForm.memo.trim(),
      })

      if (data?.status === 'ok') {
        setEditingLogId(null)
        setLogListStatus({
          type: 'success',
          message: '매매 복기 기록이 수정되었습니다.',
        })
        await fetchLogs(user.email)
      } else {
        setLogListStatus({
          type: 'error',
          message: data?.message || '매매 복기 수정에 실패했습니다.',
        })
      }
    } catch (err) {
      setLogListStatus({
        type: 'error',
        message:
          err instanceof Error
            ? `매매 복기 수정 실패: ${err.message}`
            : '매매 복기 수정 중 오류가 발생했습니다.',
      })
    } finally {
      setEditSubmitLoading(false)
    }
  }

  // 매매 복기 삭제 (Delete)
  const handleDeleteLog = async (log) => {
    if (!user?.email || !log?.log_id || deletingLogId) return

    const stockTitle =
      log.stock_name ||
      ipoMap.get(String(log.ipo_id ?? '').trim())?.stock_name ||
      log.ipo_id ||
      '해당 종목'

    const confirmed = window.confirm(
      `[${stockTitle}] 매매 복기 기록을 삭제하시겠습니까?\n삭제된 기록은 복구할 수 없습니다.`,
    )
    if (!confirmed) return

    setDeletingLogId(log.log_id)
    setLogListStatus({ type: 'info', message: '매매 복기 기록을 삭제하는 중입니다...' })

    try {
      const data = await postApi({
        action: 'deleteLog',
        log_id: log.log_id,
        user_email: user.email,
      })

      if (data?.status === 'ok') {
        if (editingLogId === log.log_id) {
          setEditingLogId(null)
        }
        setLogListStatus({
          type: 'success',
          message: `[${stockTitle}] 매매 복기 기록이 삭제되었습니다.`,
        })
        await fetchLogs(user.email)
      } else {
        setLogListStatus({
          type: 'error',
          message: data?.message || '매매 복기 삭제에 실패했습니다.',
        })
      }
    } catch (err) {
      setLogListStatus({
        type: 'error',
        message:
          err instanceof Error
            ? `매매 복기 삭제 실패: ${err.message}`
            : '매매 복기 삭제 중 오류가 발생했습니다.',
      })
    } finally {
      setDeletingLogId('')
    }
  }

  // 투표 및 한줄 평 등록
  const handleSubmitVote = async (event) => {
    event.preventDefault()
    if (!user?.email) {
      setVoteStatus({ type: 'error', message: '투표 및 한줄 평을 등록하려면 먼저 Google 로그인을 완료해 주세요.' })
      return
    }
    if (!selectedVoteIpoId) {
      setVoteStatus({ type: 'error', message: '투표할 공모주 종목을 선택해 주세요.' })
      return
    }

    setVoteSubmitLoading(true)
    setVoteStatus({ type: 'info', message: '투표 및 한줄 평을 저장하는 중입니다...' })

    try {
      const data = await postApi({
        action: 'addVote',
        user_email: user.email,
        ipo_id: selectedVoteIpoId,
        strategy: voteForm.strategy,
        comment: voteForm.comment.trim(),
      })

      if (data?.status === 'ok') {
        setVoteStatus({
          type: 'success',
          message: '매도 타이밍 투표와 한줄 평이 등록되었습니다.',
        })
        setVoteForm((prev) => ({ ...prev, comment: '' }))
        await fetchVotes()
      } else {
        setVoteStatus({
          type: 'error',
          message: data?.message || '투표 등록에 실패했습니다.',
        })
      }
    } catch (err) {
      setVoteStatus({
        type: 'error',
        message:
          err instanceof Error
            ? `투표 등록 실패: ${err.message}`
            : '투표 등록 중 오류가 발생했습니다.',
      })
    } finally {
      setVoteSubmitLoading(false)
    }
  }

  const handleLikeVote = async (voteId) => {
    if (!voteId || likingVoteId) return
    if (!user?.email) {
      setVoteStatus({
        type: 'error',
        message: '공감 기능을 사용하려면 먼저 Google 로그인을 완료해 주세요.',
      })
      return
    }
    setLikingVoteId(voteId)
    try {
      const data = await postApi({
        action: 'likeVote',
        vote_id: voteId,
        user_email: user.email,
      })
      if (data?.status === 'ok') {
        setVotes((prev) =>
          prev.map((item) => {
            const currentId = item.vote_id ?? item.comment_id
            if (currentId === voteId) {
              return {
                ...item,
                likes: data.likes,
                liked_by_me: Boolean(data.liked),
              }
            }
            return item
          }),
        )
        setVoteStatus(null)
      } else {
        setVoteStatus({
          type: 'error',
          message: data?.message || '공감 처리에 실패했습니다.',
        })
      }
    } catch (err) {
      setVoteStatus({
        type: 'error',
        message:
          err instanceof Error
            ? `공감 처리 실패: ${err.message}`
            : '공감 처리 중 오류가 발생했습니다.',
      })
    } finally {
      setLikingVoteId('')
    }
  }

  // [Step 5-1] 개인 매매 패턴 AI 분석 실행 (1일 2회 제한)
  const handleAnalyzeLogs = async () => {
    if (aiAnalyzeLoading) return
    if (!user?.email) {
      setAiAnalyzeStatus({
        type: 'error',
        message: '개인 매매 패턴 AI 분석을 실행하려면 먼저 Google 로그인을 완료해 주세요.',
      })
      return
    }
    if (logs.length === 0) {
      setAiAnalyzeStatus({
        type: 'error',
        message: '분석할 매매 복기 기록이 없습니다. 매매 복기 탭에서 1건 이상 등록해 주세요.',
      })
      return
    }
    if (aiQuota.remaining_today <= 0) {
      setAiAnalyzeStatus({
        type: 'error',
        message: `오늘의 개인 AI 분석 한도(1일 ${aiQuota.daily_limit}회)를 모두 사용했습니다. 내일(KST 00:00 이후) 다시 이용할 수 있습니다.`,
      })
      return
    }

    setAiAnalyzeLoading(true)
    setAiAnalyzeStatus({
      type: 'info',
      message: 'Gemini AI가 누적 매매 기록과 복기 메모를 분석하고 있습니다...',
    })

    try {
      const data = await postApi({
        action: 'analyzeLogs',
        user_email: user.email,
      })

      if (data?.quota) {
        setAiQuota({
          used_today: Number(data.quota.used_today) || 0,
          daily_limit: Number(data.quota.daily_limit) || DAILY_PERSONAL_AI_LIMIT,
          remaining_today:
            data.quota.remaining_today !== undefined
              ? Number(data.quota.remaining_today)
              : 0,
          date_kst: data.quota.date_kst || '',
        })
      }

      if (data?.status === 'ok' && data?.report) {
        setPersonalReports((prev) => [data.report, ...prev])
        setAiAnalyzeStatus({
          type: 'success',
          message: `개인 매매 패턴 AI 분석이 완료되었습니다.${
            data.model ? ` (모델: ${data.model})` : ''
          }`,
        })
      } else {
        setAiAnalyzeStatus({
          type: 'error',
          message: data?.message || 'AI 매매 패턴 분석에 실패했습니다.',
        })
      }
    } catch (err) {
      setAiAnalyzeStatus({
        type: 'error',
        message:
          err instanceof Error
            ? `AI 분석 요청 실패: ${err.message}`
            : 'AI 분석 요청 중 오류가 발생했습니다.',
      })
    } finally {
      setAiAnalyzeLoading(false)
    }
  }

  // [Step 5-2] 종목별 투자 심리 3줄 요약 실행
  const handleSummarizeVotes = async () => {
    if (aiSummaryLoading) return
    if (!user?.email) {
      setAiSummaryStatus({
        type: 'error',
        message: 'AI 투자 심리 요약을 생성하려면 먼저 Google 로그인을 완료해 주세요.',
      })
      return
    }
    if (!selectedVoteIpoId) {
      setAiSummaryStatus({
        type: 'error',
        message: '대상 공모주 종목을 선택해 주세요.',
      })
      return
    }
    if (filteredVotes.length === 0) {
      setAiSummaryStatus({
        type: 'error',
        message: '요약할 투표 및 한줄 평 데이터가 없습니다.',
      })
      return
    }

    setAiSummaryLoading(true)
    setAiSummaryStatus({
      type: 'info',
      message: 'Gemini AI가 참여자 투표 분포와 한줄 평을 3줄로 요약하고 있습니다...',
    })

    try {
      const data = await postApi({
        action: 'summarizeVotes',
        ipo_id: selectedVoteIpoId,
        user_email: user.email,
      })

      if (data?.status === 'ok' && data?.report) {
        setStockReports((prev) => [data.report, ...prev])
        setAiSummaryStatus({
          type: 'success',
          message: '종목별 AI 투자 심리 3줄 요약이 갱신되었습니다.',
        })
      } else {
        setAiSummaryStatus({
          type: 'error',
          message: data?.message || 'AI 투자 심리 요약 생성에 실패했습니다.',
        })
      }
    } catch (err) {
      setAiSummaryStatus({
        type: 'error',
        message:
          err instanceof Error
            ? `AI 요약 요청 실패: ${err.message}`
            : 'AI 요약 요청 중 오류가 발생했습니다.',
      })
    } finally {
      setAiSummaryLoading(false)
    }
  }

  // 개인 매매 복기 요약 통계
  const logSummary = useMemo(() => {
    if (logs.length === 0) {
      return { count: 0, avgRate: null, totalProfit: null }
    }
    const rates = logs.map((l) => parseNumeric(l.profit_rate)).filter((v) => v !== null)
    const avgRate = rates.length > 0 ? rates.reduce((sum, v) => sum + v, 0) / rates.length : null

    let estimatedTotal = 0
    let hasEstimate = false
    logs.forEach((log) => {
      const ipo = ipoMap.get(String(log.ipo_id ?? '').trim())
      const offer = parseNumeric(ipo?.offer_price)
      const sell = parseNumeric(log.sell_price)
      const qty = parseNumeric(log.buy_qty ?? log.qty)
      if (offer !== null && sell !== null && qty !== null) {
        estimatedTotal += (sell - offer) * qty
        hasEstimate = true
      }
    })

    return {
      count: logs.length,
      avgRate,
      totalProfit: hasEstimate ? estimatedTotal : null,
    }
  }, [logs, ipoMap])

  // 종목별 투표 집계
  const votesByIpoCount = useMemo(() => {
    const counts = new Map()
    votes.forEach((vote) => {
      const key = String(vote.ipo_id ?? '').trim()
      if (!key) return
      counts.set(key, (counts.get(key) || 0) + 1)
    })
    return counts
  }, [votes])

  const filteredVotes = useMemo(() => {
    const target = String(selectedVoteIpoId || '').trim()
    const matched = target
      ? votes.filter((vote) => String(vote.ipo_id ?? '').trim() === target)
      : votes
    return [...matched].sort((a, b) => {
      const timeA = new Date(a.created_at || 0).getTime()
      const timeB = new Date(b.created_at || 0).getTime()
      return timeB - timeA
    })
  }, [votes, selectedVoteIpoId])

  const voteStats = useMemo(() => {
    const total = filteredVotes.length
    return VOTE_STRATEGIES.map((strategy) => {
      const count = filteredVotes.filter(
        (vote) => (vote.strategy ?? vote.vote_type) === strategy.value,
      ).length
      const percent = total > 0 ? Math.round((count / total) * 100) : 0
      return {
        ...strategy,
        count,
        percent,
      }
    })
  }, [filteredVotes])

  const sortedLogs = useMemo(() => {
    return [...logs].sort((a, b) => {
      const timeA = new Date(a.created_at || 0).getTime()
      const timeB = new Date(b.created_at || 0).getTime()
      return timeB - timeA
    })
  }, [logs])

  const selectedVoteIpo = ipoMap.get(selectedVoteIpoId) || null

  const latestPersonalReport = personalReports.length > 0 ? personalReports[0] : null
  const pastPersonalReports = personalReports.slice(1)

  const selectedStockAiReport = useMemo(() => {
    const target = String(selectedVoteIpoId || '').trim()
    if (!target) return null
    return stockReports.find((r) => String(r.target_id || '').trim() === target) || null
  }, [stockReports, selectedVoteIpoId])

  return (
    <div className="app-shell">
      <header className="page-header">
        <div className="page-title-group">
          <h1 className="page-title">IPO-Log AI</h1>
          <p className="page-subtitle">
            공모주 매매 복기, 종목별 투표 및 Gemini AI 패턴 분석 노트
          </p>
        </div>

        <div className="env-pills" aria-label="환경 변수 설정 상태">
          <span className={`env-pill ${GOOGLE_CLIENT_ID ? 'is-ready' : ''}`}>
            <span className="env-dot" aria-hidden="true" />
            OAuth {GOOGLE_CLIENT_ID ? '연결됨' : '미설정'}
          </span>
          <span className={`env-pill ${APPS_SCRIPT_URL ? 'is-ready' : ''}`}>
            <span className="env-dot" aria-hidden="true" />
            API {APPS_SCRIPT_URL ? '연결됨' : '미설정'}
          </span>
        </div>
      </header>

      <main className="main-stack">
        {/* 로그인 섹션 */}
        <section className={`panel auth-panel ${user ? 'is-authenticated' : ''}`} aria-labelledby="auth-section-title">
          <div className="panel-header">
            <div className="panel-heading">
              <h2 id="auth-section-title" className="panel-title">
                Google 계정 인증
              </h2>
              <p className="panel-caption">
                로그인 후 개인 매매 복기 관리(등록·수정·삭제)와 종목별 매도 타이밍 투표에 참여할 수 있습니다.
              </p>
            </div>
          </div>

          <div className="panel-body">
            {!GOOGLE_CLIENT_ID && (
              <div className="status-banner warning" role="alert">
                <span className="status-icon" aria-hidden="true">
                  !
                </span>
                <div>
                  <code>.env</code> 파일의 <code>VITE_GOOGLE_CLIENT_ID</code>가 비어 있습니다.
                  Google Cloud Console에서 발급받은 OAuth 클라이언트 ID를 입력한 뒤 개발 서버를
                  재시작하세요.
                </div>
              </div>
            )}

            <div className="auth-content">
              {user ? (
                <div className="user-profile-row" id="authenticated-user-card">
                  <div className="user-identity">
                    {user.picture ? (
                      <img
                        src={user.picture}
                        alt={user.name || '사용자 프로필'}
                        className="user-avatar"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="user-avatar-fallback" aria-hidden="true">
                        {getInitials(user)}
                      </div>
                    )}
                    <div className="user-meta">
                      <span className="user-name" id="user-display-name">
                        {user.name || '이름 정보 없음'}
                      </span>
                      <span className="user-email" id="user-email">
                        {user.email || '이메일 정보 없음'}
                      </span>
                    </div>
                  </div>

                  <button
                    id="logout-button"
                    type="button"
                    className="btn btn-danger-outline"
                    onClick={handleLogout}
                  >
                    로그아웃
                  </button>
                </div>
              ) : (
                <div className="auth-login-row">
                  <p className="auth-hint">
                    Google 계정으로 로그인하면 발급된 ID 토큰을 Apps Script 백엔드에서 검증한 뒤
                    본인 전용 매매 기록을 불러옵니다.
                  </p>
                  <div className="google-btn-slot" id="google-login-container">
                    {GOOGLE_CLIENT_ID ? (
                      <GoogleLogin
                        onSuccess={handleGoogleSuccess}
                        onError={handleGoogleError}
                        useOneTap={false}
                      />
                    ) : (
                      <button type="button" className="btn" disabled>
                        Client ID 설정 필요
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {authStatus && (
              <div
                id="auth-status-message"
                className={`status-banner ${authStatus.type}`}
                role={authStatus.type === 'error' ? 'alert' : 'status'}
                aria-live="polite"
                aria-busy={authLoading}
              >
                <span className="status-icon" aria-hidden="true">
                  {authStatus.type === 'success'
                    ? '✓'
                    : authStatus.type === 'error'
                      ? '!'
                      : 'i'}
                </span>
                <div>{authStatus.message}</div>
              </div>
            )}
          </div>
        </section>

        {/* 탭 내비게이션 */}
        <nav className="tab-nav" aria-label="주요 메뉴">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'ipos' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('ipos')}
          >
            공모주 목록
            <span className="tab-count">{sortedActiveIpos.length}</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'logs' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('logs')}
          >
            매매 복기
            <span className="tab-count">{logs.length}</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'votes' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('votes')}
          >
            <span className="tab-label-full">투표 · 한줄 평</span>
            <span className="tab-label-mobile">투표·한줄평</span>
            <span className="tab-count">{votes.length}</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'ai' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('ai')}
          >
            <span className="tab-label-full">AI 패턴 분석</span>
            <span className="tab-label-mobile">AI 분석</span>
            <span className="tab-count">
              {user ? `${aiQuota.remaining_today}/${aiQuota.daily_limit}` : 'AI'}
            </span>
          </button>
        </nav>

        {/* 탭 1: 공모주 목록 */}
        {activeTab === 'ipos' && (
          <section className="panel" aria-labelledby="ipo-section-title">
            <div className="panel-header">
              <div className="panel-heading">
                <h2 id="ipo-section-title" className="panel-title">
                  공모주 목록
                  {!iposLoading && !iposError && (
                    <span className="count-badge">{displayedIpos.length}건</span>
                  )}
                </h2>
                <p className="panel-caption">
                  상장일 이후 {POST_LISTING_RETENTION_DAYS}일까지 기본 표시하며, 이후 상장완료
                  종목은 숨김 처리됩니다.
                </p>
              </div>

              <div className="panel-actions">
                <button
                  id="refresh-ipos-button"
                  type="button"
                  className="btn"
                  onClick={() => {
                    fetchIpos()
                    fetchVotes()
                  }}
                  disabled={iposLoading}
                >
                  {iposLoading ? '불러오는 중...' : '새로고침'}
                </button>
              </div>
            </div>

            {!iposLoading && !iposError && ipos.length > 0 && (
              <div className="ipo-filter-bar" role="group" aria-label="공모주 목록 보기 필터">
                <button
                  type="button"
                  className={`filter-pill ${ipoFilter === 'active' ? 'is-active' : ''}`}
                  aria-pressed={ipoFilter === 'active'}
                  onClick={() => setIpoFilter('active')}
                >
                  진행·최근
                  <span className="filter-count">{sortedActiveIpos.length}</span>
                </button>
                <button
                  type="button"
                  className={`filter-pill ${ipoFilter === 'completed' ? 'is-active' : ''}`}
                  aria-pressed={ipoFilter === 'completed'}
                  onClick={() => setIpoFilter('completed')}
                >
                  상장완료
                  <span className="filter-count">{sortedCompletedIpos.length}</span>
                </button>
                <button
                  type="button"
                  className={`filter-pill ${ipoFilter === 'all' ? 'is-active' : ''}`}
                  aria-pressed={ipoFilter === 'all'}
                  onClick={() => setIpoFilter('all')}
                >
                  전체
                  <span className="filter-count">{ipos.length}</span>
                </button>
              </div>
            )}

            <div className="dart-links-bar" aria-label="공식 공모주 일정 참고 링크">
              <div className="dart-links-group">
                <a
                  href={dartCalendarLinks.currentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dart-link-btn"
                >
                  {dartCalendarLinks.currentLabel}
                </a>
                <a
                  href={dartCalendarLinks.nextUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dart-link-btn"
                >
                  {dartCalendarLinks.nextLabel}
                </a>
                <a
                  href={dartCalendarLinks.kindUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dart-link-btn"
                >
                  KIND 신규상장
                </a>
              </div>
              {lastDartSync?.run_at_kst && (
                <span className="dart-sync-meta">
                  OPENDART 동기화: {lastDartSync.run_at_kst}
                  {lastDartSync.status === 'ERROR' ? ' (오류)' : ''}
                </span>
              )}
            </div>

            <div className="panel-body panel-body-flush">
              {iposLoading ? (
                <div className="skeleton-list" aria-label="공모주 목록을 불러오는 중">
                  <div className="skeleton-row" />
                  <div className="skeleton-row" />
                  <div className="skeleton-row" />
                </div>
              ) : iposError ? (
                <div className="panel-body">
                  <div id="ipo-error-message" className="status-banner error" role="alert">
                    <span className="status-icon" aria-hidden="true">
                      !
                    </span>
                    <div>{iposError}</div>
                  </div>
                </div>
              ) : ipos.length === 0 ? (
                <div className="empty-state">
                  <p className="empty-state-title">표시할 공모주 데이터가 없습니다.</p>
                  <p className="empty-state-desc">
                    Google Sheets <code>IPO_List</code> 시트에 종목을 추가한 뒤 새로고침하세요.
                  </p>
                </div>
              ) : displayedIpos.length === 0 ? (
                <div className="empty-state">
                  {ipoFilter === 'active' ? (
                    <>
                      <p className="empty-state-title">
                        현재 진행 중이거나 상장 후 {POST_LISTING_RETENTION_DAYS}일 이내인 공모주가
                        없습니다.
                      </p>
                      <p className="empty-state-desc">
                        상장완료되어 숨김 처리된 종목 {sortedCompletedIpos.length}건을 별도로
                        조회할 수 있습니다.
                      </p>
                      {sortedCompletedIpos.length > 0 && (
                        <button
                          type="button"
                          className="btn btn-sm empty-state-btn"
                          onClick={() => setIpoFilter('completed')}
                        >
                          상장완료 종목 보기 ({sortedCompletedIpos.length}건)
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="empty-state-title">숨김 처리된 상장완료 종목이 없습니다.</p>
                      <p className="empty-state-desc">
                        상장 후 {POST_LISTING_RETENTION_DAYS}일이 지난 종목이 자동으로 이 목록으로
                        이동합니다.
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <>
                  <div className="table-scroll">
                    <table className="ipo-table" id="ipo-list-table">
                      <thead>
                        <tr>
                          <th scope="col">종목명</th>
                          <th scope="col">상장일</th>
                          <th scope="col" className="col-numeric">
                            공모가
                          </th>
                          <th scope="col" className="col-actions">
                            바로가기
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {displayedIpos.map((item) => {
                          const { key: ipoKey, ipo, index, status, statusLabel, dDayLabel } = item
                          const voteCount = votesByIpoCount.get(ipoKey) || 0
                          const dartViewerUrl = getDartViewerUrl(ipo.rcept_no)
                          const subDateText = String(ipo.sub_date || '').trim()
                          const syncStatusUpper = String(ipo.sync_status || '').trim().toUpperCase()
                          const rowClass =
                            status === 'today'
                              ? 'is-today-row'
                              : status === 'completed' || status === 'withdrawn'
                                ? 'is-completed-row'
                                : ''
                          return (
                            <tr key={`${ipoKey}-${index}`} className={rowClass}>
                              <td className="stock-name">
                                <div className="stock-name-main">
                                  <span className="stock-name-text">{ipo.stock_name || '-'}</span>
                                  <span className={`ipo-status-badge is-${status}`}>
                                    {statusLabel}
                                    {dDayLabel ? ` · ${dDayLabel}` : ''}
                                  </span>
                                  {syncStatusUpper === 'REVIEW' && (
                                    <span className="ipo-sync-badge">검수대기</span>
                                  )}
                                </div>
                                <div className="cell-sub-row">
                                  {ipo.ipo_id && <span className="cell-sub">{ipo.ipo_id}</span>}
                                  {subDateText && (
                                    <span className="cell-sub-date">청약: {subDateText}</span>
                                  )}
                                </div>
                              </td>
                              <td className="listing-date" data-label="상장일">
                                {formatListingDate(ipo.listing_date)}
                              </td>
                              <td className="col-numeric offer-price" data-label="공모가">
                                {formatOfferPrice(ipo.offer_price)}
                              </td>
                              <td className="col-actions">
                                <div className={`row-actions ${dartViewerUrl ? 'has-dart' : ''}`}>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => handleJumpToLog(ipoKey)}
                                  >
                                    복기 작성
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-primary-outline"
                                    onClick={() => handleJumpToVote(ipoKey)}
                                  >
                                    투표 ({voteCount})
                                  </button>
                                  {dartViewerUrl && (
                                    <a
                                      href={dartViewerUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="btn btn-sm btn-dart-link"
                                    >
                                      DART 공시
                                    </a>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  {ipoFilter === 'active' && sortedCompletedIpos.length > 0 && (
                    <div className="ipo-hidden-notice">
                      <span>
                        상장 후 {POST_LISTING_RETENTION_DAYS}일이 지나 숨김 처리된 상장완료 종목{' '}
                        <strong>{sortedCompletedIpos.length}건</strong>
                      </span>
                      <button
                        type="button"
                        className="btn-link"
                        onClick={() => setIpoFilter('completed')}
                      >
                        보기
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        )}

        {/* 탭 2: 개인 매매 복기 */}
        {activeTab === 'logs' && (
          <div className="section-stack">
            {!user && (
              <div className="status-banner warning" role="status">
                <span className="status-icon" aria-hidden="true">
                  !
                </span>
                <div>
                  개인 매매 복기 기록은 로그인한 계정의 이메일 기준으로 분리 조회·저장됩니다. 상단
                  Google 계정 인증 영역에서 먼저 로그인해 주세요.
                </div>
              </div>
            )}

            {/* 요약 지표 */}
            <div className="summary-grid summary-grid-trade">
              <div className="summary-card">
                <span className="summary-label">누적 복기 건수</span>
                <strong className="summary-value">{logSummary.count}건</strong>
              </div>
              <div className="summary-card">
                <span className="summary-label">평균 수익률</span>
                <strong
                  className={`summary-value ${
                    logSummary.avgRate > 0
                      ? 'text-profit'
                      : logSummary.avgRate < 0
                        ? 'text-loss'
                        : ''
                  }`}
                >
                  {logSummary.avgRate === null ? '-' : formatProfitRate(logSummary.avgRate)}
                </strong>
              </div>
              <div className="summary-card">
                <span className="summary-label">추정 실현 손익</span>
                <strong
                  className={`summary-value ${
                    logSummary.totalProfit > 0
                      ? 'text-profit'
                      : logSummary.totalProfit < 0
                        ? 'text-loss'
                        : ''
                  }`}
                >
                  {logSummary.totalProfit === null
                    ? '-'
                    : `${logSummary.totalProfit > 0 ? '+' : ''}${Math.round(
                        logSummary.totalProfit,
                      ).toLocaleString('ko-KR')}원`}
                </strong>
              </div>
            </div>

            {/* 매매 복기 작성 폼 */}
            <section className="panel" aria-labelledby="log-form-title">
              <div className="panel-header">
                <div className="panel-heading">
                  <h2 id="log-form-title" className="panel-title">
                    매매 복기 기록 추가
                  </h2>
                  <p className="panel-caption">
                    종목과 매도가를 입력하면 공모가 대비 수익률이 자동 계산됩니다.
                  </p>
                </div>
              </div>

              <div className="panel-body">
                <form className="form-grid" onSubmit={handleSubmitLog}>
                  <div className="form-field form-field-full">
                    <label className="form-label" htmlFor="log-ipo-select">
                      공모주 종목
                    </label>
                    <select
                      id="log-ipo-select"
                      className="form-control"
                      value={logForm.ipo_id}
                      onChange={(e) => {
                        setProfitManual(false)
                        setLogForm((prev) => ({ ...prev, ipo_id: e.target.value }))
                      }}
                      disabled={ipos.length === 0}
                    >
                      {sortedAllIpos.length === 0 ? (
                        <option value="">불러온 공모주 종목이 없습니다</option>
                      ) : (
                        <>
                          {sortedActiveIpos.length > 0 && (
                            <optgroup
                              label={`진행 · 상장 후 ${POST_LISTING_RETENTION_DAYS}일 이내 (${sortedActiveIpos.length}건)`}
                            >
                              {sortedActiveIpos.map((item) => (
                                <option key={`${item.key}-${item.index}`} value={item.key}>
                                  [{item.statusLabel}
                                  {item.dDayLabel ? ` ${item.dDayLabel}` : ''}] {item.ipo.stock_name || item.key}{' '}
                                  (공모가 {formatOfferPrice(item.ipo.offer_price)} · 상장일{' '}
                                  {item.dateStr || '-'})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {sortedCompletedIpos.length > 0 && (
                            <optgroup label={`상장완료 (${sortedCompletedIpos.length}건)`}>
                              {sortedCompletedIpos.map((item) => (
                                <option key={`${item.key}-${item.index}`} value={item.key}>
                                  [상장완료] {item.ipo.stock_name || item.key} (공모가{' '}
                                  {formatOfferPrice(item.ipo.offer_price)} · 상장일{' '}
                                  {item.dateStr || '-'})
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </>
                      )}
                    </select>
                  </div>

                  <div className="form-field">
                    <label className="form-label" htmlFor="log-buy-qty">
                      배정 수량 (주)
                    </label>
                    <input
                      id="log-buy-qty"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      step="1"
                      className="form-control"
                      placeholder="예: 3"
                      value={logForm.buy_qty}
                      onChange={(e) =>
                        setLogForm((prev) => ({ ...prev, buy_qty: e.target.value }))
                      }
                      required
                    />
                  </div>

                  <div className="form-field">
                    <label className="form-label" htmlFor="log-sell-price">
                      매도가 (원)
                    </label>
                    <input
                      id="log-sell-price"
                      type="number"
                      inputMode="numeric"
                      min="0"
                      step="10"
                      className="form-control"
                      placeholder={
                        selectedLogOfferPrice
                          ? `공모가 ${selectedLogOfferPrice.toLocaleString('ko-KR')}원`
                          : '예: 24500'
                      }
                      value={logForm.sell_price}
                      onChange={(e) => {
                        setProfitManual(false)
                        setLogForm((prev) => ({ ...prev, sell_price: e.target.value }))
                      }}
                      required
                    />
                  </div>

                  <div className="form-field form-field-mobile-full">
                    <label className="form-label" htmlFor="log-profit-rate">
                      수익률 (%)
                    </label>
                    <input
                      id="log-profit-rate"
                      type="number"
                      step="0.01"
                      className="form-control"
                      placeholder="자동 계산"
                      value={logForm.profit_rate}
                      onChange={(e) => {
                        setProfitManual(true)
                        setLogForm((prev) => ({ ...prev, profit_rate: e.target.value }))
                      }}
                    />
                  </div>

                  <div className="form-field form-field-full">
                    <label className="form-label" htmlFor="log-memo">
                      매매 판단 근거 및 복기 메모
                    </label>
                    <textarea
                      id="log-memo"
                      rows={3}
                      className="form-control form-textarea"
                      placeholder="예: 시초가 체결강도가 약해 9시 5분 전량 매도. 다음에는 호가 잔량 변화를 10분 이상 관찰할 것."
                      value={logForm.memo}
                      onChange={(e) => setLogForm((prev) => ({ ...prev, memo: e.target.value }))}
                    />
                  </div>

                  <div className="form-actions form-field-full">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={!user || logSubmitLoading || ipos.length === 0}
                    >
                      {logSubmitLoading ? '저장 중...' : '매매 복기 저장'}
                    </button>
                  </div>
                </form>

                {logStatus && (
                  <div className={`status-banner ${logStatus.type} form-feedback`} role="status">
                    <span className="status-icon" aria-hidden="true">
                      {logStatus.type === 'success'
                        ? '✓'
                        : logStatus.type === 'error'
                          ? '!'
                          : 'i'}
                    </span>
                    <div>{logStatus.message}</div>
                  </div>
                )}
              </div>
            </section>

            {/* 내 매매 복기 목록 (조회 / 수정 / 삭제) */}
            <section className="panel" aria-labelledby="log-list-title">
              <div className="panel-header">
                <div className="panel-heading">
                  <h2 id="log-list-title" className="panel-title">
                    내 매매 복기 목록
                    <span className="count-badge">{sortedLogs.length}건</span>
                  </h2>
                  <p className="panel-caption">
                    저장된 매매 복기 기록을 조회, 수정하거나 삭제할 수 있습니다.
                  </p>
                </div>

                <div className="panel-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => user?.email && fetchLogs(user.email)}
                    disabled={!user || logsLoading}
                  >
                    {logsLoading ? '불러오는 중...' : '새로고침'}
                  </button>
                </div>
              </div>

              {logListStatus && (
                <div className="list-status-wrap">
                  <div className={`status-banner ${logListStatus.type}`} role="status">
                    <span className="status-icon" aria-hidden="true">
                      {logListStatus.type === 'success'
                        ? '✓'
                        : logListStatus.type === 'error'
                          ? '!'
                          : 'i'}
                    </span>
                    <div>{logListStatus.message}</div>
                  </div>
                </div>
              )}

              <div className="panel-body panel-body-flush">
                {!user ? (
                  <div className="empty-state">
                    <p className="empty-state-title">로그인이 필요합니다.</p>
                    <p className="empty-state-desc">
                      Google 로그인을 완료하면 저장된 본인 매매 복기 목록이 표시됩니다.
                    </p>
                  </div>
                ) : logsLoading ? (
                  <div className="skeleton-list">
                    <div className="skeleton-row" />
                    <div className="skeleton-row" />
                  </div>
                ) : logsError ? (
                  <div className="panel-body">
                    <div className="status-banner error" role="alert">
                      <span className="status-icon" aria-hidden="true">
                        !
                      </span>
                      <div>{logsError}</div>
                    </div>
                  </div>
                ) : sortedLogs.length === 0 ? (
                  <div className="empty-state">
                    <p className="empty-state-title">등록된 매매 복기 기록이 없습니다.</p>
                    <p className="empty-state-desc">
                      위 입력 폼에서 첫 번째 공모주 매매 복기를 기록해 보세요.
                    </p>
                  </div>
                ) : (
                  <div className="card-list">
                    {sortedLogs.map((log, index) => {
                      const rateNum = parseNumeric(log.profit_rate)
                      const qty = log.buy_qty ?? log.qty
                      const stockTitle =
                        log.stock_name ||
                        ipoMap.get(String(log.ipo_id ?? '').trim())?.stock_name ||
                        log.ipo_id ||
                        '종목 미상'
                      const isEditing = Boolean(log.log_id) && editingLogId === log.log_id
                      const isDeleting = Boolean(log.log_id) && deletingLogId === log.log_id
                      const hasCurrentIpoInList = ipoMap.has(editForm.ipo_id)

                      return (
                        <article
                          key={`${log.log_id || 'log'}-${index}`}
                          className={`record-card ${isEditing ? 'is-editing' : ''}`}
                        >
                          {isEditing ? (
                            <form className="inline-edit-form" onSubmit={handleUpdateLog}>
                              <div className="inline-edit-header">
                                <span className="inline-edit-badge">기록 수정 중</span>
                                <span className="record-meta">
                                  {formatDateTimeKst(log.created_at)}
                                </span>
                              </div>

                              <div className="form-grid">
                                <div className="form-field form-field-full">
                                  <label className="form-label" htmlFor={`edit-ipo-${log.log_id}`}>
                                    공모주 종목
                                  </label>
                                  <select
                                    id={`edit-ipo-${log.log_id}`}
                                    className="form-control"
                                    value={editForm.ipo_id}
                                    onChange={(e) => {
                                      setEditProfitManual(false)
                                      setEditForm((prev) => ({ ...prev, ipo_id: e.target.value }))
                                    }}
                                  >
                                    {!hasCurrentIpoInList && editForm.ipo_id && (
                                      <option value={editForm.ipo_id}>
                                        {editForm.stock_name || editForm.ipo_id}
                                      </option>
                                    )}
                                    {sortedActiveIpos.length > 0 && (
                                      <optgroup
                                        label={`진행 · 상장 후 ${POST_LISTING_RETENTION_DAYS}일 이내 (${sortedActiveIpos.length}건)`}
                                      >
                                        {sortedActiveIpos.map((item) => (
                                          <option key={`${item.key}-${item.index}`} value={item.key}>
                                            [{item.statusLabel}] {item.ipo.stock_name || item.key}{' '}
                                            (공모가 {formatOfferPrice(item.ipo.offer_price)})
                                          </option>
                                        ))}
                                      </optgroup>
                                    )}
                                    {sortedCompletedIpos.length > 0 && (
                                      <optgroup label={`상장완료 (${sortedCompletedIpos.length}건)`}>
                                        {sortedCompletedIpos.map((item) => (
                                          <option key={`${item.key}-${item.index}`} value={item.key}>
                                            [상장완료] {item.ipo.stock_name || item.key} (공모가{' '}
                                            {formatOfferPrice(item.ipo.offer_price)})
                                          </option>
                                        ))}
                                      </optgroup>
                                    )}
                                  </select>
                                </div>

                                <div className="form-field">
                                  <label className="form-label" htmlFor={`edit-qty-${log.log_id}`}>
                                    배정 수량 (주)
                                  </label>
                                  <input
                                    id={`edit-qty-${log.log_id}`}
                                    type="number"
                                    inputMode="numeric"
                                    min="1"
                                    step="1"
                                    className="form-control"
                                    value={editForm.buy_qty}
                                    onChange={(e) =>
                                      setEditForm((prev) => ({ ...prev, buy_qty: e.target.value }))
                                    }
                                    required
                                  />
                                </div>

                                <div className="form-field">
                                  <label className="form-label" htmlFor={`edit-sell-${log.log_id}`}>
                                    매도가 (원)
                                  </label>
                                  <input
                                    id={`edit-sell-${log.log_id}`}
                                    type="number"
                                    inputMode="numeric"
                                    min="0"
                                    step="10"
                                    className="form-control"
                                    value={editForm.sell_price}
                                    onChange={(e) => {
                                      setEditProfitManual(false)
                                      setEditForm((prev) => ({
                                        ...prev,
                                        sell_price: e.target.value,
                                      }))
                                    }}
                                    required
                                  />
                                </div>

                                <div className="form-field form-field-mobile-full">
                                  <label className="form-label" htmlFor={`edit-rate-${log.log_id}`}>
                                    수익률 (%)
                                  </label>
                                  <input
                                    id={`edit-rate-${log.log_id}`}
                                    type="number"
                                    step="0.01"
                                    className="form-control"
                                    value={editForm.profit_rate}
                                    onChange={(e) => {
                                      setEditProfitManual(true)
                                      setEditForm((prev) => ({
                                        ...prev,
                                        profit_rate: e.target.value,
                                      }))
                                    }}
                                  />
                                </div>

                                <div className="form-field form-field-full">
                                  <label className="form-label" htmlFor={`edit-memo-${log.log_id}`}>
                                    복기 메모
                                  </label>
                                  <textarea
                                    id={`edit-memo-${log.log_id}`}
                                    rows={3}
                                    className="form-control form-textarea"
                                    value={editForm.memo}
                                    onChange={(e) =>
                                      setEditForm((prev) => ({ ...prev, memo: e.target.value }))
                                    }
                                  />
                                </div>
                              </div>

                              <div className="inline-edit-actions">
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={handleCancelEditLog}
                                  disabled={editSubmitLoading}
                                >
                                  취소
                                </button>
                                <button
                                  type="submit"
                                  className="btn btn-sm btn-primary"
                                  disabled={editSubmitLoading}
                                >
                                  {editSubmitLoading ? '저장 중...' : '수정 저장'}
                                </button>
                              </div>
                            </form>
                          ) : (
                            <>
                              <div className="record-card-top">
                                <div>
                                  <h3 className="record-title">{stockTitle}</h3>
                                  <span className="record-meta">
                                    {formatDateTimeKst(log.created_at)}
                                  </span>
                                </div>

                                <div className="record-card-actions record-card-actions-log">
                                  <span
                                    className={`rate-badge ${
                                      rateNum > 0
                                        ? 'is-profit'
                                        : rateNum < 0
                                          ? 'is-loss'
                                          : ''
                                    }`}
                                  >
                                    {formatProfitRate(log.profit_rate)}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => handleStartEditLog(log)}
                                    disabled={!log.log_id || editSubmitLoading || Boolean(deletingLogId)}
                                  >
                                    수정
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-danger-outline"
                                    onClick={() => handleDeleteLog(log)}
                                    disabled={!log.log_id || editSubmitLoading || Boolean(deletingLogId)}
                                  >
                                    {isDeleting ? '삭제 중...' : '삭제'}
                                  </button>
                                </div>
                              </div>

                              <div className="record-metrics">
                                <span>
                                  배정 수량: {qty ? `${Number(qty).toLocaleString('ko-KR')}주` : '-'}
                                </span>
                                <span>매도가: {formatOfferPrice(log.sell_price)}</span>
                              </div>

                              {log.memo && <p className="record-memo">{log.memo}</p>}
                            </>
                          )}
                        </article>
                      )
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {/* 탭 3: 종목별 매도 타이밍 투표 및 한줄 평 */}
        {activeTab === 'votes' && (
          <div className="section-stack">
            {/* 종목 선택 및 투표 현황 */}
            <section className="panel" aria-labelledby="vote-stats-title">
              <div className="panel-header">
                <div className="panel-heading">
                  <h2 id="vote-stats-title" className="panel-title">
                    종목별 매도 타이밍 투표 현황
                  </h2>
                  <p className="panel-caption">
                    종목을 선택해 전체 참여자의 매도 전략 비율과 한줄 평을 확인합니다.
                  </p>
                </div>

                <div className="panel-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => fetchVotes()}
                    disabled={votesLoading}
                  >
                    {votesLoading ? '불러오는 중...' : '새로고침'}
                  </button>
                </div>
              </div>

              <div className="panel-body">
                <div className="form-field">
                  <label className="form-label" htmlFor="vote-ipo-select">
                    대상 공모주 선택
                  </label>
                  <select
                    id="vote-ipo-select"
                    className="form-control"
                    value={selectedVoteIpoId}
                    onChange={(e) => {
                      setSelectedVoteIpoId(e.target.value)
                      setVoteStatus(null)
                      setAiSummaryStatus(null)
                    }}
                    disabled={ipos.length === 0}
                  >
                    {sortedAllIpos.length === 0 ? (
                      <option value="">불러온 공모주 종목이 없습니다</option>
                    ) : (
                      <>
                        {sortedActiveIpos.length > 0 && (
                          <optgroup
                            label={`진행 · 상장 후 ${POST_LISTING_RETENTION_DAYS}일 이내 (${sortedActiveIpos.length}건)`}
                          >
                            {sortedActiveIpos.map((item) => {
                              const count = votesByIpoCount.get(item.key) || 0
                              return (
                                <option key={`${item.key}-${item.index}`} value={item.key}>
                                  [{item.statusLabel}
                                  {item.dDayLabel ? ` ${item.dDayLabel}` : ''}] {item.ipo.stock_name || item.key}{' '}
                                  (상장일 {item.dateStr || '-'} · 투표 {count}건)
                                </option>
                              )
                            })}
                          </optgroup>
                        )}
                        {sortedCompletedIpos.length > 0 && (
                          <optgroup label={`상장완료 (${sortedCompletedIpos.length}건)`}>
                            {sortedCompletedIpos.map((item) => {
                              const count = votesByIpoCount.get(item.key) || 0
                              return (
                                <option key={`${item.key}-${item.index}`} value={item.key}>
                                  [상장완료] {item.ipo.stock_name || item.key} (상장일{' '}
                                  {item.dateStr || '-'} · 투표 {count}건)
                                </option>
                              )
                            })}
                          </optgroup>
                        )}
                      </>
                    )}
                  </select>
                </div>

                {selectedVoteIpo && (
                  <div className="selected-ipo-strip">
                    <span>
                      <strong>{selectedVoteIpo.stock_name}</strong>
                    </span>
                    <span>공모가 {formatOfferPrice(selectedVoteIpo.offer_price)}</span>
                    <span>상장일 {formatListingDate(selectedVoteIpo.listing_date)}</span>
                    {String(selectedVoteIpo.sub_date || '').trim() && (
                      <span>청약일 {String(selectedVoteIpo.sub_date).trim()}</span>
                    )}
                    <span>총 참여 {filteredVotes.length}건</span>
                    {getDartViewerUrl(selectedVoteIpo.rcept_no) && (
                      <span>
                        <a
                          href={getDartViewerUrl(selectedVoteIpo.rcept_no)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-link"
                        >
                          DART 공시 보기
                        </a>
                      </span>
                    )}
                  </div>
                )}

                <div className="vote-bars">
                  {voteStats.map((stat) => (
                    <div key={stat.value} className="vote-bar-item">
                      <div className="vote-bar-header">
                        <span className="vote-bar-label">{stat.label}</span>
                        <span className="vote-bar-metric">
                          {stat.count}표 ({stat.percent}%)
                        </span>
                      </div>
                      <div
                        className="vote-bar-track"
                        role="progressbar"
                        aria-valuenow={stat.percent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <div className="vote-bar-fill" style={{ width: `${stat.percent}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* AI 투자 심리 3줄 요약 */}
            <section className="panel" aria-labelledby="ai-sentiment-title">
              <div className="panel-header">
                <div className="panel-heading">
                  <h2 id="ai-sentiment-title" className="panel-title">
                    Gemini AI 투자 심리 3줄 요약
                  </h2>
                  <p className="panel-caption">
                    {selectedVoteIpo
                      ? `${selectedVoteIpo.stock_name}에 모인 투표 분포와 참여자 한줄 평을 종합 요약합니다.`
                      : '대상 공모주를 선택하면 AI 투자 심리 요약을 확인할 수 있습니다.'}
                  </p>
                </div>

                <div className="panel-actions panel-actions-full">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleSummarizeVotes}
                    disabled={
                      !user ||
                      aiSummaryLoading ||
                      !selectedVoteIpoId ||
                      filteredVotes.length === 0
                    }
                  >
                    {aiSummaryLoading
                      ? '요약 생성 중...'
                      : selectedStockAiReport
                        ? 'AI 요약 갱신'
                        : 'AI 3줄 요약 생성'}
                  </button>
                </div>
              </div>

              <div className="panel-body">
                {aiSummaryStatus && (
                  <div
                    className={`status-banner ${aiSummaryStatus.type}`}
                    role="status"
                    style={{ marginBottom: '14px' }}
                  >
                    <span className="status-icon" aria-hidden="true">
                      {aiSummaryStatus.type === 'success'
                        ? '✓'
                        : aiSummaryStatus.type === 'error'
                          ? '!'
                          : 'i'}
                    </span>
                    <div>{aiSummaryStatus.message}</div>
                  </div>
                )}

                {selectedStockAiReport ? (
                  <div className="ai-report-box">
                    <div className="ai-report-meta">
                      <span className="ai-badge">종목 심리 요약</span>
                      <span className="record-meta">
                        생성 시각: {formatDateTimeKst(selectedStockAiReport.created_at)}
                      </span>
                    </div>
                    <div className="ai-report-text">{selectedStockAiReport.summary_text}</div>
                  </div>
                ) : (
                  <p className="ai-empty-note">
                    아직 생성된 AI 투자 심리 요약이 없습니다.
                    {filteredVotes.length === 0
                      ? ' 먼저 투표와 한줄 평을 1건 이상 등록해 주세요.'
                      : !user
                        ? ' Google 로그인 후 요약 생성 버튼을 누르면 분석 결과가 저장됩니다.'
                        : ' 우측 상단의 [AI 3줄 요약 생성] 버튼을 눌러 분석을 실행하세요.'}
                  </p>
                )}
              </div>
            </section>

            {/* 투표 참여 폼 */}
            <section className="panel" aria-labelledby="vote-form-title">
              <div className="panel-header">
                <div className="panel-heading">
                  <h2 id="vote-form-title" className="panel-title">
                    매도 전략 투표 및 한줄 평 작성
                  </h2>
                  <p className="panel-caption">
                    {selectedVoteIpo
                      ? `${selectedVoteIpo.stock_name} 종목에 대한 본인의 매도 전략과 의견을 남깁니다.`
                      : '대상 공모주를 선택한 뒤 참여할 수 있습니다.'}
                  </p>
                </div>
              </div>

              <div className="panel-body">
                {!user && (
                  <div
                    className="status-banner warning"
                    role="status"
                    style={{ marginBottom: '16px' }}
                  >
                    <span className="status-icon" aria-hidden="true">
                      !
                    </span>
                    <div>투표와 한줄 평을 등록하려면 상단에서 Google 로그인을 먼저 진행해 주세요.</div>
                  </div>
                )}

                <form className="form-grid" onSubmit={handleSubmitVote}>
                  <div className="form-field form-field-full">
                    <span className="form-label">매도 전략 선택</span>
                    <div className="strategy-grid">
                      {VOTE_STRATEGIES.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={`strategy-option ${
                            voteForm.strategy === option.value ? 'is-selected' : ''
                          }`}
                          onClick={() =>
                            setVoteForm((prev) => ({ ...prev, strategy: option.value }))
                          }
                        >
                          <span className="strategy-name">{option.label}</span>
                          <span className="strategy-desc">{option.desc}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="form-field form-field-full">
                    <label className="form-label" htmlFor="vote-comment">
                      한줄 평 (선택)
                    </label>
                    <input
                      id="vote-comment"
                      type="text"
                      maxLength={140}
                      className="form-control"
                      placeholder="예: 의무보유확약 비율이 낮아 시초가 대응이 유리해 보입니다."
                      value={voteForm.comment}
                      onChange={(e) =>
                        setVoteForm((prev) => ({ ...prev, comment: e.target.value }))
                      }
                    />
                  </div>

                  <div className="form-actions form-field-full">
                    <button
                      type="submit"
                      className="btn btn-primary"
                      disabled={!user || voteSubmitLoading || !selectedVoteIpoId}
                    >
                      {voteSubmitLoading ? '등록 중...' : '투표 및 한줄 평 등록'}
                    </button>
                  </div>
                </form>

                {voteStatus && (
                  <div className={`status-banner ${voteStatus.type} form-feedback`} role="status">
                    <span className="status-icon" aria-hidden="true">
                      {voteStatus.type === 'success'
                        ? '✓'
                        : voteStatus.type === 'error'
                          ? '!'
                          : 'i'}
                    </span>
                    <div>{voteStatus.message}</div>
                  </div>
                )}
              </div>
            </section>

            {/* 한줄 평 피드 */}
            <section className="panel" aria-labelledby="vote-feed-title">
              <div className="panel-header">
                <div className="panel-heading">
                  <h2 id="vote-feed-title" className="panel-title">
                    참여자 한줄 평
                    <span className="count-badge">{filteredVotes.length}건</span>
                  </h2>
                  <p className="panel-caption">
                    로그인한 계정당 1회 공감할 수 있으며, 다시 누르면 공감이 취소됩니다.
                  </p>
                </div>
              </div>

              <div className="panel-body panel-body-flush">
                {votesLoading ? (
                  <div className="skeleton-list">
                    <div className="skeleton-row" />
                    <div className="skeleton-row" />
                  </div>
                ) : votesError ? (
                  <div className="panel-body">
                    <div className="status-banner error" role="alert">
                      <span className="status-icon" aria-hidden="true">
                        !
                      </span>
                      <div>{votesError}</div>
                    </div>
                  </div>
                ) : filteredVotes.length === 0 ? (
                  <div className="empty-state">
                    <p className="empty-state-title">아직 등록된 투표와 한줄 평이 없습니다.</p>
                    <p className="empty-state-desc">
                      이 종목에 대한 첫 번째 매도 타이밍 의견을 등록해 보세요.
                    </p>
                  </div>
                ) : (
                  <div className="card-list">
                    {filteredVotes.map((vote, index) => {
                      const voteId = vote.vote_id ?? vote.comment_id
                      const strategyLabel = vote.strategy ?? vote.vote_type ?? '전략 미지정'
                      const likeCount = Number(vote.likes) || 0
                      const isLiked = Boolean(vote.liked_by_me)
                      return (
                        <article key={`${voteId || 'vote'}-${index}`} className="record-card">
                          <div className="record-card-top">
                            <div className="vote-meta-group">
                              <span className="strategy-pill">{strategyLabel}</span>
                              <span className="record-meta">{maskEmail(vote.user_email)}</span>
                              <span className="record-meta">
                                {formatDateTimeKst(vote.created_at)}
                              </span>
                            </div>
                            <button
                              type="button"
                              className={`btn btn-sm ${isLiked ? 'btn-primary-outline' : ''}`}
                              aria-pressed={isLiked}
                              title={
                                !user
                                  ? '로그인 후 공감할 수 있습니다.'
                                  : isLiked
                                    ? '다시 클릭하면 공감이 취소됩니다.'
                                    : '이 한줄 평에 공감합니다.'
                              }
                              onClick={() => handleLikeVote(voteId)}
                              disabled={!voteId || likingVoteId === voteId}
                            >
                              {likingVoteId === voteId
                                ? '처리 중...'
                                : isLiked
                                  ? `공감됨 ${likeCount}`
                                  : `공감 ${likeCount}`}
                            </button>
                          </div>
                          <p className="record-memo">
                            {vote.comment ? vote.comment : '(한줄 평 없이 전략만 투표함)'}
                          </p>
                        </article>
                      )
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
        {/* 탭 4: Gemini AI 개인 매매 패턴 분석 */}
        {activeTab === 'ai' && (
          <div className="section-stack">
            {!user && (
              <div className="status-banner warning" role="status">
                <span className="status-icon" aria-hidden="true">
                  !
                </span>
                <div>
                  개인 매매 패턴 AI 분석은 로그인한 계정의 매매 복기 기록을 기반으로 실행되며,
                  계정당 1일 {DAILY_PERSONAL_AI_LIMIT}회까지 이용할 수 있습니다. 상단에서 먼저
                  로그인해 주세요.
                </div>
              </div>
            )}

            {/* 할당량 및 분석 대상 요약 */}
            <div className="summary-grid">
              <div className="summary-card">
                <span className="summary-label">분석 대상 매매 복기</span>
                <strong className="summary-value">{logs.length}건</strong>
              </div>
              <div className="summary-card">
                <span className="summary-label">오늘 남은 분석 횟수 (KST)</span>
                <strong
                  className={`summary-value ${
                    user && aiQuota.remaining_today === 0 ? 'text-loss' : ''
                  }`}
                >
                  {user ? `${aiQuota.remaining_today} / ${aiQuota.daily_limit}회` : '-'}
                </strong>
              </div>
              <div className="summary-card">
                <span className="summary-label">누적 AI 리포트</span>
                <strong className="summary-value">{personalReports.length}건</strong>
              </div>
            </div>

            {/* 최신 AI 분석 실행 및 결과 패널 */}
            <section className="panel" aria-labelledby="ai-personal-title">
              <div className="panel-header">
                <div className="panel-heading">
                  <h2 id="ai-personal-title" className="panel-title">
                    개인 매매 패턴 AI 분석
                  </h2>
                  <p className="panel-caption">
                    누적 매매 기록과 복기 메모를 Gemini AI가 진단합니다. (1일{' '}
                    {aiQuota.daily_limit}회 제한 · 매일 00:00 KST 초기화)
                  </p>
                </div>

                <div className="panel-actions panel-actions-dual">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => user?.email && fetchAiReports(user.email)}
                    disabled={!user || aiReportsLoading || aiAnalyzeLoading}
                  >
                    {aiReportsLoading ? '조회 중...' : '새로고침'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleAnalyzeLogs}
                    disabled={
                      !user ||
                      aiAnalyzeLoading ||
                      logs.length === 0 ||
                      aiQuota.remaining_today <= 0
                    }
                  >
                    {aiAnalyzeLoading
                      ? 'AI 분석 중...'
                      : aiQuota.remaining_today <= 0
                        ? '오늘 한도 소진 (0/2)'
                        : '내 매매 패턴 AI 분석 실행'}
                  </button>
                </div>
              </div>

              <div className="panel-body">
                {aiAnalyzeStatus && (
                  <div
                    className={`status-banner ${aiAnalyzeStatus.type}`}
                    role="status"
                    style={{ marginBottom: '16px' }}
                  >
                    <span className="status-icon" aria-hidden="true">
                      {aiAnalyzeStatus.type === 'success'
                        ? '✓'
                        : aiAnalyzeStatus.type === 'error'
                          ? '!'
                          : 'i'}
                    </span>
                    <div>{aiAnalyzeStatus.message}</div>
                  </div>
                )}

                {!user ? (
                  <div className="empty-state">
                    <p className="empty-state-title">로그인이 필요합니다.</p>
                    <p className="empty-state-desc">
                      Google 로그인 후 본인의 매매 복기 기록을 기반으로 AI 패턴 분석을 실행할 수
                      있습니다.
                    </p>
                  </div>
                ) : aiReportsLoading && !latestPersonalReport ? (
                  <div className="skeleton-list">
                    <div className="skeleton-row" />
                    <div className="skeleton-row" />
                    <div className="skeleton-row" />
                  </div>
                ) : latestPersonalReport ? (
                  <div className="ai-report-box">
                    <div className="ai-report-meta">
                      <span className="ai-badge">최신 분석 리포트</span>
                      <span className="record-meta">
                        생성 시각: {formatDateTimeKst(latestPersonalReport.created_at)}
                      </span>
                    </div>
                    <div className="ai-report-text">{latestPersonalReport.summary_text}</div>
                  </div>
                ) : (
                  <div className="empty-state">
                    <p className="empty-state-title">아직 생성된 AI 분석 리포트가 없습니다.</p>
                    <p className="empty-state-desc">
                      {logs.length === 0
                        ? '먼저 [매매 복기] 탭에서 매매 기록을 1건 이상 등록해 주세요.'
                        : '우측 상단의 [내 매매 패턴 AI 분석 실행] 버튼을 눌러 첫 분석을 시작하세요.'}
                    </p>
                  </div>
                )}
              </div>
            </section>

            {/* 이전 분석 이력 */}
            {user && pastPersonalReports.length > 0 && (
              <section className="panel" aria-labelledby="ai-history-title">
                <div className="panel-header">
                  <div className="panel-heading">
                    <h2 id="ai-history-title" className="panel-title">
                      이전 AI 분석 이력
                      <span className="count-badge">{pastPersonalReports.length}건</span>
                    </h2>
                    <p className="panel-caption">
                      저장된 이전 분석 리포트는 일일 횟수를 차감하지 않고 언제든 다시 열람할 수
                      있습니다.
                    </p>
                  </div>
                </div>

                <div className="panel-body panel-body-flush">
                  <div className="card-list">
                    {pastPersonalReports.map((report, index) => (
                      <article
                        key={`${report.report_id || 'rpt'}-${index}`}
                        className="record-card"
                      >
                        <div className="ai-report-meta">
                          <span className="strategy-pill">저장된 리포트</span>
                          <span className="record-meta">
                            {formatDateTimeKst(report.created_at)}
                          </span>
                        </div>
                        <div className="ai-report-text ai-report-text-compact">
                          {report.summary_text}
                        </div>
                      </article>
                    ))}
                  </div>
                </div>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  )
}

export default App
