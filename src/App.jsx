import { useCallback, useEffect, useState } from 'react'
import { GoogleLogin, googleLogout } from '@react-oauth/google'
import './App.css'

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim()
const APPS_SCRIPT_URL = (import.meta.env.VITE_APPS_SCRIPT_URL || '').trim()

function buildGetIposUrl(baseUrl) {
  const separator = baseUrl.includes('?') ? '&' : '?'
  return `${baseUrl}${separator}action=getIpos`
}

function formatOfferPrice(value) {
  if (value === null || value === undefined || value === '') {
    return '-'
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `${value.toLocaleString('ko-KR')}원`
  }
  const text = String(value).trim()
  if (/^\d+$/.test(text)) {
    return `${Number(text).toLocaleString('ko-KR')}원`
  }
  return text
}

function extractIpoList(payload) {
  if (Array.isArray(payload)) {
    return { items: payload, error: null }
  }
  if (payload && typeof payload === 'object') {
    if (payload.status && payload.status !== 'ok') {
      return {
        items: [],
        error: payload.message || payload.error || '공모주 목록을 불러오지 못했습니다.',
      }
    }
    const list = payload.ipos ?? payload.data ?? payload.items
    if (Array.isArray(list)) {
      return { items: list, error: null }
    }
  }
  return {
    items: [],
    error: '서버 응답 형식이 올바르지 않습니다. 배열 또는 { data/ipos } 형식을 확인해 주세요.',
  }
}

function getInitials(user) {
  const source = (user?.name || user?.email || '?').trim()
  return source.slice(0, 1).toUpperCase()
}

const MISSING_APPS_SCRIPT_MSG =
  '.env 파일의 VITE_APPS_SCRIPT_URL 값이 비어 있습니다. Apps Script 웹 앱 URL을 입력한 뒤 개발 서버를 재시작해 주세요.'

async function requestIpos(url, signal) {
  const response = await fetch(buildGetIposUrl(url), {
    method: 'GET',
    signal,
  })

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} 오류가 발생했습니다.`)
  }

  const data = await response.json()
  return extractIpoList(data)
}

function App() {
  const [ipos, setIpos] = useState([])
  const [iposLoading, setIposLoading] = useState(Boolean(APPS_SCRIPT_URL))
  const [iposError, setIposError] = useState(
    APPS_SCRIPT_URL ? '' : MISSING_APPS_SCRIPT_MSG,
  )

  const [user, setUser] = useState(null)
  const [authLoading, setAuthLoading] = useState(false)
  const [authStatus, setAuthStatus] = useState(null)

  useEffect(() => {
    if (!APPS_SCRIPT_URL) {
      return undefined
    }

    const controller = new AbortController()

    requestIpos(APPS_SCRIPT_URL, controller.signal)
      .then(({ items, error }) => {
        if (controller.signal.aborted) return
        if (error) {
          setIpos([])
          setIposError(error)
        } else {
          setIpos(items)
          setIposError('')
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

    return () => controller.abort()
  }, [])

  const fetchIpos = useCallback(async () => {
    if (!APPS_SCRIPT_URL) {
      setIpos([])
      setIposError(MISSING_APPS_SCRIPT_MSG)
      return
    }

    setIposLoading(true)
    setIposError('')

    try {
      const { items, error } = await requestIpos(APPS_SCRIPT_URL)

      if (error) {
        setIpos([])
        setIposError(error)
      } else {
        setIpos(items)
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
        message:
          'VITE_APPS_SCRIPT_URL이 설정되지 않아 백엔드 로그인 요청을 보낼 수 없습니다.',
      })
      return
    }

    setAuthLoading(true)
    setAuthStatus({
      type: 'info',
      message: 'Apps Script 백엔드에서 Google ID 토큰을 검증하고 있습니다...',
    })

    try {
      const response = await fetch(APPS_SCRIPT_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify({
          action: 'login',
          id_token: idToken,
        }),
      })

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} 오류가 발생했습니다.`)
      }

      const data = await response.json()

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
    setAuthStatus({
      type: 'info',
      message: '로그아웃되었습니다.',
    })
  }

  return (
    <div className="app-shell">
      <header className="page-header">
        <div className="page-title-group">
          <h1 className="page-title">공모주 &amp; Google OAuth 연동 테스트</h1>
          <p className="page-subtitle">
            Google 로그인 ID 토큰 검증 및 Google Apps Script 공모주 목록 조회 화면
          </p>
        </div>

        <div className="env-pills" aria-label="환경 변수 설정 상태">
          <span className={`env-pill ${GOOGLE_CLIENT_ID ? 'is-ready' : ''}`}>
            <span className="env-dot" aria-hidden="true" />
            OAuth Client ID {GOOGLE_CLIENT_ID ? '설정됨' : '미설정'}
          </span>
          <span className={`env-pill ${APPS_SCRIPT_URL ? 'is-ready' : ''}`}>
            <span className="env-dot" aria-hidden="true" />
            Apps Script URL {APPS_SCRIPT_URL ? '설정됨' : '미설정'}
          </span>
        </div>
      </header>

      <main className="main-stack">
        <section className="panel" aria-labelledby="auth-section-title">
          <div className="panel-header">
            <div className="panel-heading">
              <h2 id="auth-section-title" className="panel-title">
                Google OAuth 로그인
              </h2>
              <p className="panel-caption">
                로그인 성공 시 <code>POST /exec</code>로 <code>action: &quot;login&quot;</code>과{' '}
                <code>id_token</code>을 전송합니다.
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
                    Google 계정으로 로그인하면 발급된 ID 토큰을 Apps Script 백엔드에 전달해
                    사용자 정보를 검증합니다.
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

        <section className="panel" aria-labelledby="ipo-section-title">
          <div className="panel-header">
            <div className="panel-heading">
              <h2 id="ipo-section-title" className="panel-title">
                공모주 목록
                {!iposLoading && !iposError && (
                  <span className="count-badge">{ipos.length}건</span>
                )}
              </h2>
              <p className="panel-caption">
                <code>GET ?action=getIpos</code> 응답 데이터
              </p>
            </div>

            <div className="panel-actions">
              <button
                id="refresh-ipos-button"
                type="button"
                className="btn"
                onClick={fetchIpos}
                disabled={iposLoading}
              >
                {iposLoading ? '불러오는 중...' : '새로고침'}
              </button>
            </div>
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
                  Apps Script의 <code>getIpos</code> 응답에 항목이 추가되면 여기에 표시됩니다.
                </p>
              </div>
            ) : (
              <div className="table-scroll">
                <table className="ipo-table" id="ipo-list-table">
                  <thead>
                    <tr>
                      <th scope="col">종목명</th>
                      <th scope="col">상장일</th>
                      <th scope="col" className="col-numeric">
                        공모가
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {ipos.map((ipo, index) => (
                      <tr key={`${ipo.stock_name ?? 'ipo'}-${ipo.listing_date ?? index}-${index}`}>
                        <td className="stock-name">{ipo.stock_name || '-'}</td>
                        <td className="listing-date">{ipo.listing_date || '-'}</td>
                        <td className="col-numeric offer-price">
                          {formatOfferPrice(ipo.offer_price)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  )
}

export default App
