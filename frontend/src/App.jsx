import React, { useState, useRef, useEffect } from 'react';
import { Upload, FileDown, Trash2, Combine, ZoomIn, ZoomOut, ChevronLeft, ChevronRight, LayoutDashboard, Pencil, Check } from 'lucide-react';
import PDFViewer from './PDFViewer';
import './App.css';

const API_BASE = 'http://localhost:8000';

function App() {
  const [file, setFile] = useState(null);
  const [pdfId, setPdfId] = useState(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [numPages, setNumPages] = useState(1);
  const [scale, setScale] = useState(1.5);
  const [selections, setSelections] = useState([]);
  const [pdfDimensions, setPdfDimensions] = useState({ width: 0, height: 0 });
  const [isExtracting, setIsExtracting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');
  const [activeSelectionId, setActiveSelectionId] = useState(null);
  const fileInputRef = useRef(null);

  // ── Restore session from localStorage on mount ─────────────────────
  useEffect(() => {
    const saved = localStorage.getItem('pdfex_session');
    if (!saved) return;
    try {
      const { pdfId: id, pageNumber: pg, scale: sc, selections: sels, numPages: np } = JSON.parse(saved);
      if (!id) return;
      // Verify the PDF still exists on the backend before restoring
      fetch(`${API_BASE}/render/${id}/1`, { method: 'HEAD' })
        .then(res => {
          if (res.ok) {
            setPdfId(id);
            setPageNumber(pg || 1);
            setScale(sc || 1.5);
            setSelections(sels || []);
            if (np) setNumPages(np);
          } else {
            localStorage.removeItem('pdfex_session');
          }
        })
        .catch(() => localStorage.removeItem('pdfex_session'));
    } catch {
      localStorage.removeItem('pdfex_session');
    }
  }, []);

  // ── Persist session to localStorage on state changes ────────────────
  useEffect(() => {
    if (!pdfId) return;
    localStorage.setItem('pdfex_session', JSON.stringify({ pdfId, pageNumber, scale, selections, numPages }));
  }, [pdfId, pageNumber, scale, selections, numPages]);

  const clearSession = () => {
    localStorage.removeItem('pdfex_session');
    setFile(null);
    setPdfId(null);
    setSelections([]);
    setPageNumber(1);
    setNumPages(1);
    setActiveSelectionId(null);
  };

  const processFile = async (uploadedFile) => {
    setFile(uploadedFile);
    setPageNumber(1);
    setSelections([]);
    
    // Upload to backend
    const formData = new FormData();
    formData.append('file', uploadedFile);
    
    try {
      const response = await fetch(`${API_BASE}/upload`, {
        method: 'POST',
        body: formData,
      });
      const data = await response.json();
      setPdfId(data.file_id);
      if (data.num_pages) setNumPages(data.num_pages);
    } catch (error) {
      console.error("Error uploading file:", error);
      alert("Error uploading PDF to server.");
    }
  };

  const handleFileUpload = (event) => {
    const uploadedFile = event.target.files[0];
    if (uploadedFile && uploadedFile.type === 'application/pdf') {
      processFile(uploadedFile);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const droppedFile = e.dataTransfer.files[0];
      if (droppedFile.type === 'application/pdf') {
        processFile(droppedFile);
      } else {
        alert("Por favor, sube solo archivos PDF.");
      }
    }
  };
  const handlePageLoad = (pages, width, height) => {
    setNumPages(pages);
    setPdfDimensions({ width: width / scale, height: height / scale });
  };

  const deleteSelection = (id) => {
    setSelections(selections.filter(sel => sel.id !== id));
    if (activeSelectionId === id) setActiveSelectionId(null);
  };

  const navigateToSelection = (sel) => {
    setPageNumber(sel.page);
    setActiveSelectionId(sel.id);
  };

  const startRename = (e, sel, idx) => {
    e.stopPropagation();
    setEditingId(sel.id);
    setEditingName(sel.name || `Región ${idx + 1}`);
  };

  const commitRename = (id) => {
    setSelections(prev => prev.map(s => s.id === id ? { ...s, name: editingName.trim() } : s));
    setEditingId(null);
  };

  const mergeSelections = () => {
    if (selections.length < 2) return;
    
    // Only merge selections on the current page
    const currentPageSelections = selections.filter(sel => sel.page === pageNumber);
    if (currentPageSelections.length < 2) {
      alert("Debes tener al menos 2 selecciones en la PÁGINA ACTUAL para unirlas.");
      return;
    }
    
    // Find bounding box of all selections on this page
    let minX = Infinity, minY = Infinity;
    let maxX = -Infinity, maxY = -Infinity;
    
    currentPageSelections.forEach(sel => {
      minX = Math.min(minX, sel.x);
      minY = Math.min(minY, sel.y);
      maxX = Math.max(maxX, sel.x + sel.width);
      maxY = Math.max(maxY, sel.y + sel.height);
    });
    
    const mergedSelection = {
      id: crypto.randomUUID(),
      name: '',
      page: pageNumber,
      pdfWidth: currentPageSelections[0].pdfWidth,
      pdfHeight: currentPageSelections[0].pdfHeight,
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY
    };
    
    // Keep selections from other pages, replace current page selections with the merged one
    const otherPageSelections = selections.filter(sel => sel.page !== pageNumber);
    setSelections([...otherPageSelections, mergedSelection]);
  };

  const extractImages = async () => {
    if (!pdfId || selections.length === 0) return;
    setIsExtracting(true);
    
    try {
      const response = await fetch(`${API_BASE}/extract`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          pdf_id: pdfId,
          selections: selections
        }),
      });
      
      if (response.ok) {
        const data = await response.json();
        const downloadUrl = `${API_BASE}${data.download_url}`;
        window.open(downloadUrl, '_blank');
      } else {
        alert("Error extracting images.");
      }
    } catch (error) {
      console.error("Error calling extract API:", error);
    } finally {
      setIsExtracting(false);
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar */}
      <aside className="glass-panel sidebar">
        <div className="brand">
          <LayoutDashboard size={28} color="var(--accent)" />
          PDF Vectorizer
        </div>
        
        {!pdfId ? (
          <div 
            className={`upload-zone ${isDragging ? 'dragging' : ''}`} 
            onClick={() => fileInputRef.current.click()}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            style={{
              borderColor: isDragging ? 'var(--accent)' : 'var(--panel-border)',
              background: isDragging ? 'rgba(59, 130, 246, 0.1)' : 'transparent'
            }}
          >
            <Upload size={32} color="var(--accent)" />
            <p>Haz clic o arrastra un PDF aquí</p>
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handleFileUpload} 
              accept=".pdf" 
              style={{ display: 'none' }} 
            />
          </div>
        ) : (
          <div className="selections-container" style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '600' }}>Selecciones ({selections.length})</h3>
              {selections.filter(s => s.page === pageNumber).length > 1 && (
                <button className="btn btn-outline" onClick={mergeSelections} style={{ padding: '6px 10px', fontSize: '12px' }}>
                  <Combine size={14} /> Unir en Pág {pageNumber}
                </button>
              )}
            </div>
            
            <div className="selections-list">
              {selections.length === 0 ? (
                <p style={{ color: 'var(--text-muted)', fontSize: '14px', textAlign: 'center', marginTop: '20px' }}>
                  Dibuja recuadros en el PDF
                </p>
              ) : (
                selections.map((sel, idx) => (
                  <div
                    key={sel.id}
                    className={`selection-item ${activeSelectionId === sel.id ? 'active' : ''}`}
                    onClick={() => navigateToSelection(sel)}
                  >
                    <div className="selection-info" style={{ flex: 1, minWidth: 0 }}>
                      {editingId === sel.id ? (
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }} onClick={e => e.stopPropagation()}>
                          <input
                            className="rename-input"
                            autoFocus
                            value={editingName}
                            onChange={e => setEditingName(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') commitRename(sel.id); if (e.key === 'Escape') setEditingId(null); }}
                          />
                          <button className="btn btn-outline" style={{ padding: '4px 8px' }} onClick={() => commitRename(sel.id)}>
                            <Check size={13} />
                          </button>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className="selection-title" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {sel.name || `Región ${idx + 1}`}
                          </span>
                          <span style={{ fontSize: '11px', color: 'var(--accent)', flexShrink: 0 }}>(Pág. {sel.page})</span>
                          <button
                            className="btn-icon"
                            title="Renombrar"
                            onClick={e => startRename(e, sel, idx)}
                          >
                            <Pencil size={12} />
                          </button>
                        </div>
                      )}
                      <span className="selection-coords">W: {Math.round(sel.width)}  H: {Math.round(sel.height)} pts</span>
                    </div>
                    <button
                      className="btn btn-danger"
                      style={{ padding: '6px', flexShrink: 0 }}
                      onClick={e => { e.stopPropagation(); deleteSelection(sel.id); }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))
              )}
            </div>
            
            <button 
              className="btn btn-primary" 
              onClick={extractImages} 
              disabled={selections.length === 0 || isExtracting || !pdfId}
              style={{ padding: '16px', fontSize: '16px', width: '100%', marginTop: 'auto' }}
            >
              <FileDown size={20} />
              {isExtracting ? 'Procesando...' : 'Extraer como SVG (Zip)'}
            </button>
            <button className="btn btn-outline" onClick={clearSession}>
              Cambiar PDF
            </button>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <main className="glass-panel main-content">
        {pdfId ? (
          <>
            <div className="toolbar">
              <div className="toolbar-group">
                <button 
                  className="btn btn-outline" 
                  onClick={() => setPageNumber(Math.max(1, pageNumber - 1))}
                  disabled={pageNumber <= 1}
                >
                  <ChevronLeft size={16} />
                </button>
                <span style={{ fontSize: '14px', fontWeight: '500' }}>
                  Página {pageNumber} de {numPages}
                </span>
                <button 
                  className="btn btn-outline" 
                  onClick={() => setPageNumber(Math.min(numPages, pageNumber + 1))}
                  disabled={pageNumber >= numPages}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <div className="toolbar-group">
                <button className="btn btn-outline" onClick={() => setScale(scale - 0.2)} disabled={scale <= 0.5}>
                  <ZoomOut size={16} />
                </button>
                <span style={{ fontSize: '14px', width: '40px', textAlign: 'center' }}>
                  {Math.round(scale * 100)}%
                </span>
                <button className="btn btn-outline" onClick={() => setScale(scale + 0.2)} disabled={scale >= 3}>
                  <ZoomIn size={16} />
                </button>
              </div>
            </div>
            <div className="pdf-container">
              <PDFViewer
                pdfId={pdfId}
                pageNumber={pageNumber}
                scale={scale}
                onPageLoad={handlePageLoad}
                selections={selections}
                setSelections={setSelections}
                activeSelectionId={activeSelectionId}
              />
            </div>
          </>
        ) : (
          <div className="empty-state">
            <LayoutDashboard size={64} color="var(--panel-border)" />
            <h2>Sube un documento para comenzar</h2>
            <p>El documento se visualizará aquí para que puedas seleccionar regiones.</p>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
