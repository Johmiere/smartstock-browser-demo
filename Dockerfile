FROM python:3.12-slim
WORKDIR /app
COPY smartstock-demo.zip /tmp/smartstock-demo.zip
RUN python -m zipfile -e /tmp/smartstock-demo.zip /app \
    && rm /tmp/smartstock-demo.zip \
    && pip install --no-cache-dir -r requirements.txt
CMD ["python", "-B", "serve.py"]
