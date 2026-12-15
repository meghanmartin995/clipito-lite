# Contexto de construcción: la raíz del repositorio.
FROM python:3.12.8-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY api/requirements.txt api/requirements.txt
RUN pip install --no-cache-dir -r api/requirements.txt

COPY api/ api/
COPY shared/ shared/

RUN useradd --system --no-create-home app
USER app

EXPOSE 8000
# api.proxy:app toma la IP del cliente solo de los saltos del proxy de Render (y de
# Cloudflare delante); las cabeceras de proxy de uvicorn quedan apagadas.
CMD ["uvicorn", "api.proxy:app", "--host", "0.0.0.0", "--port", "8000", "--no-proxy-headers"]
