import io
import os
import re
import shutil
import uuid
import zipfile
from typing import List
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.responses import FileResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import fitz  # PyMuPDF

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-PDF-Width", "X-PDF-Height", "X-PDF-Pages"],
)

UPLOAD_DIR = "uploads"
OUTPUT_DIR = "outputs"
RENDER_SCALE = 2.0  # 144 DPI — nítido y liviano

os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(OUTPUT_DIR, exist_ok=True)


class Rect(BaseModel):
    id: str
    name: str = ""
    page: int
    pdfWidth: float
    pdfHeight: float
    x: float
    y: float
    width: float
    height: float


class ExtractRequest(BaseModel):
    pdf_id: str
    selections: List[Rect]


# ── Upload ────────────────────────────────────────────────────────────────────
@app.post("/upload")
async def upload_pdf(file: UploadFile = File(...)):
    if not file.filename.endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are allowed")

    file_id = str(uuid.uuid4())
    file_path = os.path.join(UPLOAD_DIR, f"{file_id}.pdf")

    with open(file_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    doc = fitz.open(file_path)
    num_pages = len(doc)
    doc.close()

    return {"file_id": file_id, "filename": file.filename, "num_pages": num_pages}


# ── Render page (server-side, MuPDF engine) ───────────────────────────────────
@app.get("/render/{pdf_id}/{page_num}")
async def render_page(pdf_id: str, page_num: int):
    file_path = os.path.join(UPLOAD_DIR, f"{pdf_id}.pdf")
    if not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="PDF not found")

    doc = fitz.open(file_path)

    if page_num < 1 or page_num > len(doc):
        doc.close()
        raise HTTPException(status_code=400, detail="Invalid page number")

    page = doc[page_num - 1]
    pdf_width = page.rect.width    # PDF points
    pdf_height = page.rect.height
    num_pages = len(doc)

    mat = fitz.Matrix(RENDER_SCALE, RENDER_SCALE)
    pix = page.get_pixmap(matrix=mat, alpha=False)
    img_bytes = pix.tobytes("png")
    doc.close()

    return Response(
        content=img_bytes,
        media_type="image/png",
        headers={
            "X-PDF-Width": str(pdf_width),
            "X-PDF-Height": str(pdf_height),
            "X-PDF-Pages": str(num_pages),
            "Cache-Control": "public, max-age=86400",
        },
    )


# ── Extract SVG regions ───────────────────────────────────────────────────────
@app.post("/extract")
async def extract_regions(request: ExtractRequest):
    file_path = os.path.join(UPLOAD_DIR, f"{request.pdf_id}.pdf")
    if not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="PDF not found")

    try:
        doc = fitz.open(file_path)
        zip_filename = f"{request.pdf_id}_extracted.zip"
        zip_filepath = os.path.join(OUTPUT_DIR, zip_filename)

        with zipfile.ZipFile(zip_filepath, "w") as zipf:
            for sel in request.selections:
                if sel.page < 1 or sel.page > len(doc):
                    continue

                page = doc[sel.page - 1]
                page_rect = page.rect

                scale_x = page_rect.width / sel.pdfWidth
                scale_y = page_rect.height / sel.pdfHeight

                x0 = sel.x * scale_x
                y0 = sel.y * scale_y
                x1 = (sel.x + sel.width) * scale_x
                y1 = (sel.y + sel.height) * scale_y
                clip_rect = fitz.Rect(x0, y0, x1, y1)

                # SVG vectorial (zoom infinito)
                tmp_doc = fitz.open()
                tmp_doc.insert_pdf(doc, from_page=sel.page - 1, to_page=sel.page - 1)
                tmp_page = tmp_doc[0]
                tmp_page.set_cropbox(clip_rect)
                svg_content = tmp_page.get_svg_image(matrix=fitz.Identity)
                tmp_doc.close()

                # Usar el nombre personalizado como filename (sanitizado)
                raw_name = sel.name.strip() if sel.name.strip() else f"selection_{sel.id}"
                safe_name = re.sub(r'[^\w\-_. ]', '_', raw_name)[:80]
                svg_filename = f"{safe_name}.svg"
                svg_path = os.path.join(OUTPUT_DIR, svg_filename)
                with open(svg_path, "w", encoding="utf-8") as f:
                    f.write(svg_content)
                zipf.write(svg_path, arcname=svg_filename)
                os.remove(svg_path)

        doc.close()
        return {"download_url": f"/download/{zip_filename}"}

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Download ──────────────────────────────────────────────────────────────────
@app.get("/download/{filename}")
async def download_file(filename: str):
    file_path = os.path.join(OUTPUT_DIR, filename)
    if not os.path.exists(file_path):
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(file_path, media_type="application/zip", filename=filename)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
