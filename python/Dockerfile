FROM python:3.11-slim

WORKDIR /app

COPY requirements-simple.txt .
RUN pip install --no-cache-dir -r requirements-simple.txt

COPY virtual_try_on_service.py .

# Inside the container the service must listen on all interfaces; Compose
# publishes the port to 127.0.0.1 only.
ENV HOST=0.0.0.0
EXPOSE 8000
CMD ["python", "virtual_try_on_service.py"]
