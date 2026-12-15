const path = require('path');
const express = require('express');
const session = require('express-session');
const { createContainer } = require('./container');
const routes = require('./routes');
const viewLocals = require('./middlewares/viewLocals');
const myOrders = require('./middlewares/myOrders');
const { notFound, errorHandler } = require('./middlewares/errorHandler');

function createApp(container = createContainer()) {
  const app = express();
  const { config } = container;

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  app.use(express.static(path.join(__dirname, 'public')));
  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  // Sesión en memoria para desarrollo. En producción: connect-redis o similar.
  app.use(session({
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 4 },
  }));
  app.use(viewLocals(config));
  app.use(myOrders(container));

  app.use(routes(container));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
module.exports = { createApp };
