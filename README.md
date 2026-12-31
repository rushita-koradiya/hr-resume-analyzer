# HR Resume Analyzer

A web application that reads resumes in multiple formats and turns them into a clean, structured candidate profile using large language models. Upload a resume, choose an AI provider, and get an organized overview covering contact details, education, skills, work experience, projects, certifications, and achievements — with one-click copy and Markdown export.

## Features

- **Multi-format input** — Supports PDF, DOCX, plain text/markdown/CSV/JSON, and scanned resume images (JPG, PNG, WEBP, BMP, GIF, TIFF).
- **Dual AI providers** — Switch between **Google Gemini** and **Groq** from the interface; each has its own API key and model setting.
- **Structured extraction** — Returns a consistent eight-section JSON profile:
  - Candidate Overview
  - Contact Information
  - Education
  - Technical Skills
  - Work Experience
  - Projects
  - Certifications
  - Key Achievements
- **Smart PDF handling** — Extracts embedded text with `pypdf` when available and falls back to Gemini vision OCR for scanned or image-only PDFs.
- **Robust output parsing** — Handles model responses wrapped in markdown fences or with minor JSON formatting issues, and gracefully displays raw output if structured parsing fails.
- **Clean, responsive UI** — Modern single-page interface with drag-and-drop upload, provider selector, live status of configured API keys, result preview, and copy/download actions.
- **Security-minded defaults** — 16 MB upload limit, security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`), no-store caching on API responses, and clear error messages for quota, auth, and file issues.
- **Friendly error handling** — Dedicated handling for oversized files, unsupported formats, password-protected PDFs, and expired API quotas.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Backend | Python, Flask |
| AI Providers | Google Gemini (`google-genai`), Groq (`groq`) |
| File Parsing | `pypdf`, `python-docx` |
| Configuration | `python-dotenv` |
| Frontend | HTML, CSS, Vanilla JavaScript |

## Project Structure

```text
HR-Resume-Analyzer-/
├── app.py                  # Flask routes, upload handling, error handlers
├── backend.py              # File parsing, AI calls, JSON normalization, Markdown export
├── requirements.txt        # Python dependencies
├── .env                    # API keys and optional model overrides (not committed)
├── templates/
│   ├── index.html          # Main application page
│   └── 404.html            # Custom not-found page
└── static/
    ├── app.js              # Frontend logic (upload, API calls, rendering)
    └── styles.css          # Application styling
```

## Getting Started

### Prerequisites

- Python 3.10 or newer
- A [Google Gemini API key](https://aistudio.google.com/apikey)
- A [Groq API key](https://console.groq.com/keys)

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/rushita-koradiya/HR-Resume-Analyzer-.git
   cd HR-Resume-Analyzer-
   ```

2. Create and activate a virtual environment:

   ```bash
   python -m venv venv
   # Windows
   venv\Scripts\activate
   # macOS / Linux
   source venv/bin/activate
   ```

3. Install dependencies:

   ```bash
   pip install -r requirements.txt
   ```

4. Create a `.env` file in the project root:

   ```env
   GEMINI_API_KEY=your_gemini_api_key
   GROQ_API_KEY=your_groq_api_key

   # Optional overrides
   GEMINI_MODEL=gemini-helium
   GROQ_MODEL=openai/gpt-oss-120b
   ```

5. Run the application:

   ```bash
   python app.py
   ```

6. Open [http://127.0.0.1:5000](http://127.0.0.1:5000) in your browser.

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes (for Gemini) | API key for Google Gemini. |
| `GROQ_API_KEY` | Yes (for Groq) | API key for Groq. |
| `GEMINI_MODEL` | No | Gemini model name. Defaults to `gemini-helium`. |
| `GROQ_MODEL` | No | Groq model name. Defaults to `openai/gpt-oss-120b`. |
| `PORT` | No | Port to run the server on. Defaults to `5000`. |
| `FLASK_DEBUG` | No | Set to `1` to enable Flask debug mode. |

## API Reference

### `GET /`

Renders the main web interface.

### `GET /api/config`

Returns the current configuration status.

```json
{
  "providers": ["Gemini", "Groq"],
  "models": { "Gemini": "gemini-helium", "Groq": "openai/gpt-oss-120b" },
  "gemini_key_set": true,
  "groq_key_set": true,
  "supported_extensions": [".bmp", ".csv", ".docx", ".gif", ".jpeg", ".jpg", ".json", ".log", ".markdown", ".md", ".pdf", ".png", ".tif", ".tiff", ".txt", ".webp"],
  "max_file_mb": 16
}
```

### `POST /api/extract`

Analyzes an uploaded resume.

**Form data**

| Field | Type | Description |
| --- | --- | --- |
| `file` | File | Resume file (required). |
| `provider` | String | `Gemini` or `Groq`. Defaults to `Gemini`. |

**Response**

```json
{
  "provider": "Gemini",
  "model": "gemini-helium",
  "filename": "resume.pdf",
  "source_type": "pdf",
  "used_gemini_ocr": false,
  "elapsed_seconds": 4.21,
  "structured": true,
  "result": {
    "candidate_overview": "...",
    "contact_information": { "name": "...", "email": "..." },
    "education": [],
    "technical_skills": {},
    "work_experience": [],
    "projects": [],
    "certifications": [],
    "key_achievements": []
  },
  "raw": "",
  "markdown": "# Resume Summary\n..."
}
```

**Error responses**

| Status | Meaning |
| --- | --- |
| `400` | Missing/empty file, unsupported format, or invalid request. |
| `413` | File exceeds the 16 MB limit. |
| `500` | Server configuration issue (e.g., missing API key). |
| `502` | Upstream AI provider failure. |

## How It Works

1. The uploaded file is validated for size and extension.
2. `backend.py` extracts text based on file type:
   - **Text files** are decoded directly.
   - **PDFs** use `pypdf`; scanned PDFs fall back to Gemini document OCR.
   - **DOCX** files are read with `python-docx` (including headers and tables).
   - **Images** are sent to Gemini vision.
3. A carefully engineered prompt instructs the model to return strict JSON with eight fixed sections and to never invent facts.
4. The response is parsed, normalized against section aliases, and cleaned of empty fields.
5. The structured result is returned as JSON along with a formatted Markdown version for copy/download.

## Limitations

- Legacy `.doc` files are not supported; convert them to `.docx` or `.pdf`.
- Password-protected PDFs cannot be processed.
- Groq does not support vision input directly, so image/scanned PDF uploads with Groq use Gemini OCR first and then Groq for structuring — both keys must be configured for that path.
- Extraction accuracy depends on resume quality and the selected model.

## License

This project is intended for educational and personal use.
