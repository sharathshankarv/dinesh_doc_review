FROM node:20-bookworm-slim

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

WORKDIR /app

# System dependencies for office conversion + python exporters
RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice \
    python3 \
    python3-pip \
    python3-venv \
    fonts-dejavu \
    fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

# Python dependencies used by export scripts (inside venv to avoid PEP 668 issues)
RUN python3 -m venv /opt/pyenv
ENV PATH="/opt/pyenv/bin:${PATH}"
RUN pip install --no-cache-dir python-pptx python-docx

COPY package*.json ./
RUN npm install

COPY . .
RUN node scripts/copy-pdf-worker.js
RUN npm run build

EXPOSE 3000

CMD ["npm", "run", "start"]
