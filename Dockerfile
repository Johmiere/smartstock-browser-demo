FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
ARG INSTALL_CHRONOS=false
RUN if [ "$INSTALL_CHRONOS" = "true" ]; then pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu && pip install --no-cache-dir chronos-forecasting scipy; fi
COPY app/ app/
COPY scripts/ scripts/
COPY serve.py demo-sales.csv ./
CMD ["python", "-B", "serve.py"]
