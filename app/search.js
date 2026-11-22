'use client';

import Keycloak from 'keycloak-js';
import { useEffect, useRef, useState } from 'react';

const pageSize = 10;
const dateFormat = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeZone: 'UTC' });

function Highlight({ snippet }) {
  return snippet.split(/(<mark>[\s\S]*?<\/mark>)/g).map((part, index) =>
    index % 2 ? <mark key={index}>{part.slice(6, -7)}</mark> : part
  );
}

function Result({ item }) {
  const date = new Date(item.created_at);
  const paperlessId = /^(?:paperless-)?([1-9]\d*)$/.exec(item.document_id)?.[1];
  return <article>
    <h2>{item.title || item.document_id}</h2>
    <dl>
      <div><dt>Corresponsal</dt><dd>{item.correspondent || 'Sin corresponsal'}</dd></div>
      <div><dt>Tipo</dt><dd>{item.document_type || 'Sin tipo'}</dd></div>
      <div><dt>Fecha</dt><dd>{item.created_at && !Number.isNaN(date.getTime()) ? dateFormat.format(date) : 'Sin fecha'}</dd></div>
    </dl>
    {item.highlights?.map((snippet, index) => <p key={index}><Highlight snippet={snippet} /></p>)}
    {paperlessId
      ? <a href={`/documents/${paperlessId}/details`} target="_blank" rel="noopener noreferrer">Abrir documento ↗</a>
      : <small>Referencia de origen: {item.document_id}</small>}
  </article>;
}

export default function Search({ keycloakUrl, allowManualToken }) {
  const auth = useRef(null);
  const request = useRef(null);
  const suggestionsRequest = useRef(null);
  const retryAt = useRef(0);
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [authError, setAuthError] = useState('');
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState('fulltext');
  const [suggestPrefix, setSuggestPrefix] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [searched, setSearched] = useState(null);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const canSearch = signedIn || Boolean(manualToken);
  const redirectUri = () => `${window.location.origin}/search-ui`;

  useEffect(() => {
    if (!auth.current) {
      const client = new Keycloak({ url: keycloakUrl, realm: 'paperless-ocr', clientId: 'search-ui' });
      auth.current = {
        client,
        initialized: client.init({ pkceMethod: 'S256', flow: 'standard', checkLoginIframe: false }),
      };
    }
    let active = true;
    auth.current.initialized.then(authenticated => {
      if (active) setSignedIn(authenticated);
    }).catch(() => {
      if (active) setAuthError('No se pudo iniciar la sesión con Keycloak. Recarga la página e inténtalo de nuevo.');
    }).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, [keycloakUrl]);

  async function read(path, params, signal) {
    if (Date.now() < retryAt.current) throw new Error('Se alcanzó el límite de consultas. Intenta de nuevo en unos segundos.');
    let token = manualToken;
    if (signedIn) {
      const { client } = auth.current;
      try {
        await client.updateToken(30);
        token = client.token;
      } catch {
        if (!signal.aborted) {
          client.clearToken();
          setSignedIn(false);
          setResult(null);
          setSuggestions([]);
          setSearched(null);
          setAuthError('Tu sesión venció. Vuelve a iniciar sesión.');
        }
        throw new Error('Tu sesión venció.');
      }
    }
    signal.throwIfAborted();
    if (!token) throw new Error('Inicia sesión para consultar documentos.');
    const response = await fetch(`${path}?${new URLSearchParams(params)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      cache: 'no-store',
      signal,
    });
    if (response.status === 429) {
      retryAt.current = Date.now() + (Number(response.headers.get('Retry-After')) || 10) * 1000;
      throw new Error('Se alcanzó el límite de consultas. Intenta de nuevo en unos segundos.');
    }
    if (response.status === 401) throw new Error('La sesión o el token ya no es válido. Vuelve a autenticarte.');
    if (response.status === 403) throw new Error('La cuenta no tiene permiso para consultar el servicio de búsqueda.');
    if (response.status === 503 || response.status === 502 || response.status === 504) {
      throw new Error('El servicio de búsqueda está temporalmente fuera de línea.');
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.message || `No se pudo realizar la consulta (${response.status}).`);
    }
    return response.json();
  }

  useEffect(() => {
    const prefix = suggestPrefix.trim();
    if (!canSearch || prefix.length < 2) return;
    const controller = new AbortController();
    suggestionsRequest.current = controller;
    const timer = setTimeout(async () => {
      try {
        const data = await read('/v1/suggest', { prefix, limit: '5' }, controller.signal);
        if (!controller.signal.aborted) setSuggestions(data.suggestions);
      } catch {
        if (!controller.signal.aborted) setSuggestions([]);
      }
    }, 850);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [suggestPrefix, canSearch, signedIn, manualToken]);

  useEffect(() => () => request.current?.abort(), []);

  async function search(q, selectedMode, page) {
    suggestionsRequest.current?.abort();
    setSuggestPrefix('');
    setSuggestions([]);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const data = await read('/v1/search', {
        q, mode: selectedMode, page: String(page), page_size: String(pageSize),
      }, controller.signal);
      if (controller.signal.aborted) return;
      setSearched({ q, mode: selectedMode });
      setResult(data);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  function signOut() {
    if (signedIn) {
      auth.current.client.logout({ redirectUri: redirectUri() }).catch(() => {
        setAuthError('No se pudo cerrar la sesión de Keycloak.');
      });
      return;
    }
    request.current?.abort();
    suggestionsRequest.current?.abort();
    setManualToken('');
    setTokenDraft('');
    setResult(null);
    setSearched(null);
    setSuggestions([]);
    setSuggestPrefix('');
    setLoading(false);
    setError('');
  }

  const lastPage = result ? Math.max(1, Math.ceil(Math.min(result.total, 10000) / result.page_size)) : 1;

  return <main>
    <header>
      <a href="/">Paperless</a>
      {canSearch && <button className="secondary" onClick={signOut}>Cerrar sesión</button>}
    </header>
    <h1>Búsqueda documental</h1>
    {authError && <p role="alert" className="notice">{authError}</p>}
    {!ready && <p role="status">Conectando con Keycloak…</p>}
    {ready && !canSearch && <section className="panel">
      <p>Inicia sesión para consultar los documentos a los que tienes acceso.</p>
      <button onClick={() => auth.current.client.login({ redirectUri: redirectUri() })
        .catch(() => setAuthError('No se pudo abrir el inicio de sesión.'))}>Iniciar sesión</button>
      {allowManualToken && <form className="token-form" onSubmit={event => {
        event.preventDefault();
        setManualToken(tokenDraft.trim());
        setTokenDraft('');
      }}>
        <label htmlFor="manual-token">Token de acceso para desarrollo</label>
        <input id="manual-token" type="password" autoComplete="off" required value={tokenDraft}
          onChange={event => setTokenDraft(event.target.value)} />
        <button className="secondary" disabled={!tokenDraft.trim()}>Usar token</button>
      </form>}
    </section>}
    {canSearch && <>
      <form className="panel" onSubmit={event => {
        event.preventDefault();
        if (query.trim()) search(query.trim(), mode, 1);
      }}>
        <div className="search-row">
          <div className="search-field">
            <label htmlFor="query">Buscar documentos</label>
            <input id="query" type="search" required autoComplete="off" value={query}
              placeholder="Ej. contrato de arrendamiento"
              onChange={event => {
                suggestionsRequest.current?.abort();
                setSuggestions([]);
                setQuery(event.target.value);
                setSuggestPrefix(event.target.value);
              }}
              onKeyDown={event => {
                if (event.key === 'Escape' && suggestPrefix) {
                  event.preventDefault();
                  setSuggestions([]);
                  setSuggestPrefix('');
                }
              }} />
          </div>
          <div>
            <label htmlFor="mode">Modo</label>
            <select id="mode" value={mode} onChange={event => setMode(event.target.value)}>
              <option value="fulltext">Texto completo</option>
              <option value="semantic">Semántica</option>
              <option value="hybrid">Híbrida</option>
            </select>
          </div>
          <button disabled={!query.trim()}>Buscar</button>
        </div>
        {suggestions.length > 0 && <ul className="suggestions" aria-label="Sugerencias de búsqueda">
          {suggestions.map((item, index) => <li key={`${item.document_id}-${index}`}>
            <button type="button" onClick={() => {
              setQuery(item.text);
              search(item.text, mode, 1);
            }}>{item.text}</button>
          </li>)}
        </ul>}
      </form>
      {loading && <p role="status">Buscando documentos…</p>}
      {error && <p role="alert" className="notice">{error}</p>}
      {result && <section aria-label="Resultados de búsqueda" aria-busy={loading}>
        <p role="status" className="summary">{result.total === 0 ? 'No se encontraron documentos' :
          `${result.total} ${result.total === 1 ? 'documento' : 'documentos'}`} para «{searched.q}»</p>
        <div className="results">{result.items.map(item => <Result key={item.document_id} item={item} />)}</div>
        {lastPage > 1 && <nav aria-label="Paginación" className="pagination">
          <button className="secondary" disabled={loading || result.page <= 1}
            onClick={() => search(searched.q, searched.mode, result.page - 1)}>Anterior</button>
          <span>Página {result.page} de {lastPage}</span>
          <button className="secondary" disabled={loading || result.page >= lastPage}
            onClick={() => search(searched.q, searched.mode, result.page + 1)}>Siguiente</button>
        </nav>}
      </section>}
    </>}
  </main>;
}
