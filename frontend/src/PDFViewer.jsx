import React, { useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';

const API_BASE = 'http://localhost:8000';

export default function PDFViewer({ pdfId, pageNumber, scale, onPageLoad, selections, setSelections, activeSelectionId }) {
  const selectionCanvasRef = useRef(null);
  const containerRef        = useRef(null);
  const currentRectRef      = useRef(null);

  const [imgSrc,    setImgSrc]    = useState(null);
  const [pdfDims,   setPdfDims]   = useState({ width: 0, height: 0 });
  const [isDrawing, setIsDrawing] = useState(false);
  const [startPos,  setStartPos]  = useState({ x: 0, y: 0 });
  const [currentRect, setCurrentRect] = useState(null);
  const [loading,   setLoading]   = useState(false);

  const displayW = pdfDims.width  * scale;
  const displayH = pdfDims.height * scale;

  // ── Fetch rendered page from backend (MuPDF engine) ──────────────────────
  useEffect(() => {
    if (!pdfId) return;
    let cancelled = false;
    let blobUrl   = null;

    const fetchPage = async () => {
      setLoading(true);
      try {
        const res = await fetch(`${API_BASE}/render/${pdfId}/${pageNumber}`);
        if (!res.ok || cancelled) return;

        const w     = parseFloat(res.headers.get('X-PDF-Width')  || '0');
        const h     = parseFloat(res.headers.get('X-PDF-Height') || '0');
        const pages = parseInt(res.headers.get('X-PDF-Pages')    || '1', 10);

        const blob = await res.blob();
        if (cancelled) return;

        blobUrl = URL.createObjectURL(blob);
        setImgSrc(blobUrl);
        setPdfDims({ width: w, height: h });

        if (onPageLoad) onPageLoad(pages, w * scale, h * scale);
      } catch (e) {
        console.error('Error fetching page render:', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchPage();
    return () => {
      cancelled = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [pdfId, pageNumber]);

  // ── Scroll to active selection after page renders ─────────────────────────
  useEffect(() => {
    if (!activeSelectionId) return;
    const sel = selections.find(s => s.id === activeSelectionId);
    if (!sel || sel.page !== pageNumber) return;
    const container = containerRef.current;
    if (!container) return;
    // Center the selection vertically in the container
    const selCenterY = (sel.y + sel.height / 2) * scale;
    container.scrollTo({ top: selCenterY - container.clientHeight / 2, behavior: 'smooth' });
  }, [activeSelectionId, pageNumber, imgSrc]);

  // ── Find scrollable container ─────────────────────────────────────────────
  useEffect(() => {
    if (selectionCanvasRef.current) {
      containerRef.current = selectionCanvasRef.current.closest('.pdf-container');
    }
  }, [imgSrc]);

  // ── Resize & redraw selection canvas ─────────────────────────────────────
  useEffect(() => {
    const canvas = selectionCanvasRef.current;
    if (!canvas || !displayW || !displayH) return;
    canvas.width  = Math.round(displayW);
    canvas.height = Math.round(displayH);
    drawSelections();
  }, [displayW, displayH, selections, currentRect, pageNumber]);

  const drawSelections = () => {
    const canvas = selectionCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    selections.forEach((rect, idx) => {
      if (rect.page !== pageNumber) return;
      const rx = rect.x * scale, ry = rect.y * scale;
      const rw = rect.width * scale, rh = rect.height * scale;
      const isActive = rect.id === activeSelectionId;

      // Fill
      ctx.fillStyle = isActive ? 'rgba(245,158,11,0.2)' : 'rgba(59,130,246,0.25)';
      ctx.fillRect(rx, ry, rw, rh);

      // Stroke
      ctx.strokeStyle = isActive ? '#f59e0b' : '#3b82f6';
      ctx.lineWidth   = isActive ? 2.5 : 2;
      ctx.strokeRect(rx, ry, rw, rh);

      // Active glow ring
      if (isActive) {
        ctx.strokeStyle = 'rgba(245,158,11,0.35)';
        ctx.lineWidth   = 6;
        ctx.strokeRect(rx - 3, ry - 3, rw + 6, rh + 6);
      }

      // Label
      const label = rect.name || `#${idx + 1}`;
      ctx.font = 'bold 12px Inter, sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = isActive ? '#f59e0b' : 'rgba(59,130,246,0.9)';
      ctx.fillRect(rx, ry, tw + 10, 20);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, rx + 5, ry + 14);
    });

    if (currentRect) {
      ctx.fillStyle   = 'rgba(239,68,68,0.25)';
      ctx.fillRect(currentRect.x, currentRect.y, currentRect.width, currentRect.height);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth   = 2;
      ctx.strokeRect(currentRect.x, currentRect.y, currentRect.width, currentRect.height);
    }
  };

  // ── Drawing / auto-scroll logic ───────────────────────────────────────────
  useEffect(() => {
    if (!isDrawing) {
      const r = currentRectRef.current;
      if (r && r.width > 5 && r.height > 5) {
        setSelections(prev => [...prev, {
          id:        uuidv4(),
          page:      pageNumber,
          pdfWidth:  pdfDims.width,
          pdfHeight: pdfDims.height,
          x:      r.x / scale,
          y:      r.y / scale,
          width:  r.width  / scale,
          height: r.height / scale,
        }]);
      }
      setCurrentRect(null);
      currentRectRef.current = null;
      return;
    }

    let animId;
    let autoScroll = { x: 0, y: 0 };

    const scrollLoop = () => {
      const c = containerRef.current;
      if (c && (autoScroll.x || autoScroll.y)) c.scrollBy(autoScroll.x, autoScroll.y);
      animId = requestAnimationFrame(scrollLoop);
    };
    animId = requestAnimationFrame(scrollLoop);

    const onMove = (e) => {
      const canvas = selectionCanvasRef.current;
      if (!canvas) return;
      const r    = canvas.getBoundingClientRect();
      const posX = e.clientX - r.left;
      const posY = e.clientY - r.top;
      const nr   = {
        x: Math.min(startPos.x, posX), y: Math.min(startPos.y, posY),
        width: Math.abs(posX - startPos.x), height: Math.abs(posY - startPos.y),
      };
      setCurrentRect(nr);
      currentRectRef.current = nr;

      const c = containerRef.current;
      if (c) {
        const cr = c.getBoundingClientRect();
        const sp = 15, edge = 50;
        autoScroll = {
          x: e.clientX < cr.left  + edge ? -sp : e.clientX > cr.right  - edge ? sp : 0,
          y: e.clientY < cr.top   + edge ? -sp : e.clientY > cr.bottom - edge ? sp : 0,
        };
      }
    };

    const onUp = () => setIsDrawing(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup',   onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup',   onUp);
      cancelAnimationFrame(animId);
    };
  }, [isDrawing, startPos, scale, pdfDims, pageNumber]);

  const handleMouseDown = (e) => {
    e.preventDefault();
    const canvas = selectionCanvasRef.current;
    if (!canvas) return;
    const r   = canvas.getBoundingClientRect();
    const pos = { x: e.clientX - r.left, y: e.clientY - r.top };
    setStartPos(pos);
    setIsDrawing(true);
    setCurrentRect({ ...pos, width: 0, height: 0 });
    currentRectRef.current = { ...pos, width: 0, height: 0 };
  };

  return (
    <div className="pdf-wrapper" style={{ position: 'relative', width: displayW || 600, height: displayH || 800 }}>
      {loading && (
        <div style={{
          position: 'absolute', inset: 0, display: 'flex',
          alignItems: 'center', justifyContent: 'center',
          background: 'rgba(15,15,25,0.6)', color: '#aaa', fontSize: 14, zIndex: 5,
        }}>
          Renderizando página...
        </div>
      )}
      {imgSrc && (
        <img
          src={imgSrc}
          alt={`Página ${pageNumber}`}
          draggable={false}
          style={{ display: 'block', width: displayW, height: displayH, userSelect: 'none' }}
        />
      )}
      <canvas
        ref={selectionCanvasRef}
        className="selection-canvas"
        style={{ position: 'absolute', top: 0, left: 0, width: displayW, height: displayH }}
        onMouseDown={handleMouseDown}
      />
    </div>
  );
}
