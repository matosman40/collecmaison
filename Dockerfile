FROM python:3.12-slim
LABEL org.opencontainers.image.source="https://github.com/matosman40/collecmaison"
LABEL org.opencontainers.image.description="CollecMaison : bibliothèque et collection, valeur de revente, scanner, lecture Komga"
ARG BUILD_SHA=""
ARG BUILD_DATE=""
ENV BUILD_SHA=$BUILD_SHA BUILD_DATE=$BUILD_DATE PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DATA_DIR=/data TZ=Europe/Paris
# Tesseract : lecture des tranches de livres sur les photos d'étagère
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-fra tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app ./app
VOLUME /data
EXPOSE 8095
HEALTHCHECK --interval=60s --timeout=8s --start-period=20s \
  CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8095/api/health', timeout=6)"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8095", "--proxy-headers", "--forwarded-allow-ips", "*"]
