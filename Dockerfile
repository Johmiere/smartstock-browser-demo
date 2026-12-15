FROM python:3.12-slim
WORKDIR /app
COPY smartstock-classic.zip /tmp/
RUN python -m zipfile -e /tmp/smartstock-classic.zip /app && pip install --no-cache-dir -r requirements.txt
CMD ["python", "-B", "serve.py"]
