# Centrale LSPD

Portail LSPD local en HTML, CSS et JavaScript. Les comptes, demandes, effectifs, événements et dossiers sont enregistrés dans le stockage local du navigateur. Aucun serveur, base PostgreSQL ou service externe n’est nécessaire.

## Lancer le site

Ouvrez directement [`index.html`](index.html) dans le navigateur, ou utilisez la page déjà ouverte. Pour retrouver les comptes locaux existants, gardez le même navigateur et ouvrez le fichier depuis le même chemin : le stockage du navigateur dépend de l’adresse utilisée.

Au premier lancement sans compte Capitaine ou Commandant, créez les deux comptes administrateurs. Les demandes d’accès des autres agents peuvent ensuite être approuvées depuis la page Administration.

## Données locales

Les données restent sur ce navigateur et cet appareil; elles ne sont ni partagées ni synchronisées. Ne videz pas les données du site/navigateur si vous souhaitez les conserver. Ce stockage n’est pas une vraie protection contre une personne ayant accès au navigateur ou à l’ordinateur. Utilisez uniquement des informations fictives, en particulier pour le recensement citoyen.

Les mots de passe sont hachés localement, mais cela ne rend pas les comptes inviolables : l’application n’a pas de serveur pour faire respecter les rôles. Pour un usage multi-appareil ou des données réelles, un backend sécurisé serait nécessaire.
