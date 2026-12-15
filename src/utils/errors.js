class AppError extends Error {
  constructor(message, status = 400, details = null) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
class NotFoundError extends AppError {
  constructor(message = 'No encontrado') { super(message, 404); }
}
class ValidationError extends AppError {
  constructor(details) { super('Datos inválidos', 422, details); }
}
module.exports = { AppError, NotFoundError, ValidationError };
