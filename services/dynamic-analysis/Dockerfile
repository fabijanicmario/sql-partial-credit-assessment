# DOHVATI IMAGE
FROM node:20


COPY ./ /usr/src/app/

# RADNI DIR
WORKDIR /usr/src/app

# INSTALACIJA PAKETA
RUN npm install -g nodemon
RUN npm install

# BACKGROUND
CMD nodemon -L src/bootstrap.js
