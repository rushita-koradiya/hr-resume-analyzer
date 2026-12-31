import os

from flask import Flask, jsonify, render_template, request
from werkzeug.exceptions import RequestEntityTooLarge

from backend import (
    MAX_FILE_MB,
    PROVIDER_OPTIONS,
    SUPPORTED_EXTENSIONS,
    extract_resume,
    friendly_error,
    get_config_status,
)


app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = MAX_FILE_MB * 1024 * 1024


@app.after_request
def add_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    if request.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.get("/")
def index():
    return render_template(
        "index.html",
        providers=PROVIDER_OPTIONS,
        supported_extensions=SUPPORTED_EXTENSIONS,
        max_file_mb=MAX_FILE_MB,
    )


@app.get("/api/config")
def config():
    return jsonify(get_config_status())


@app.post("/api/extract")
def extract():
    provider = request.form.get("provider", "Gemini")
    upload = request.files.get("file")
    if upload is None:
        return jsonify({"error": "No file was uploaded. Choose a resume file and try again."}), 400
    if not upload.filename:
        return jsonify({"error": "No file name was provided. Choose a resume file and try again."}), 400

    data = upload.read()
    if not data:
        return jsonify({"error": "The selected file is empty."}), 400

    try:
        result = extract_resume(upload.filename, data, provider)
    except ValueError as exc:
        return jsonify({"error": friendly_error(exc)}), 400
    except RuntimeError as exc:
        return jsonify({"error": friendly_error(exc)}), 500
    except Exception as exc:
        app.logger.exception("Resume extraction failed")
        return jsonify({"error": friendly_error(exc)}), 502
    return jsonify(result)


@app.errorhandler(RequestEntityTooLarge)
def handle_large_file(_error):
    if request.path.startswith("/api/"):
        return jsonify({"error": f"The file is too large. Maximum size is {MAX_FILE_MB} MB."}), 413
    return f"File too large. Maximum size is {MAX_FILE_MB} MB.", 413


@app.errorhandler(404)
def handle_not_found(_error):
    if request.path.startswith("/api/"):
        return jsonify({"error": "API endpoint not found."}), 404
    return render_template("404.html"), 404


if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    debug = os.getenv("FLASK_DEBUG", "0") == "1"
    print(f"Resume Extractor running at http://127.0.0.1:{port}")
    app.run(host="127.0.0.1", port=port, debug=debug)
