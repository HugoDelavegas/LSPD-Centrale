1- Fonctionnalités
- Accueil
Message de bienvenue personnalisé (grade + matricule) et horloge en direct
Informations agent : heures de service, grade, matricule
Statistiques des services : total des agents, répartition LSPD / SAHP / BCSO
Casiers judiciaires : graphique hebdomadaire (barres)
Activité des agents : graphique horaire sur 24 h (courbe)
- Centrale
Module    Description
Effectifs    Liste des agents, grades, matricules, service d'appartenance, heures
Planning    Calendrier des prises de service, formations et événements
Spécialités    Unités spécialisées (K9, moto, SWAT, négociation…) et habilitations
Dispatch    Appels en cours, assignation des unités, statuts en temps réel
Carte    Carte interactive de Los Santos / Blaine County avec positions et incidents
Citoyens    Fiches citoyens : identité, casier, véhicules, notes
Rapports d'intervention    Rédaction, historique et archivage des rapports
Code Pénal    Référentiel des infractions, amendes et peines
Mandats    Mandats de recherche / d'arrêt (badge de notifications pour les mandats actifs)
Fourrière    Gestion des véhicules mis en fourrière et de leur restitution
- Stack technique suggérée
Couche    Technologie
Front-end    React + Vite + TypeScript
UI    Tailwind CSS + shadcn/ui, icônes Lucide
Graphiques    Chart.js (react-chartjs-2)
Carte    Leaflet (carte GTA V personnalisée)
Back-end    Node.js + Express (ou NestJS)
Base de données    PostgreSQL + Prisma
Temps réel    Socket.IO (dispatch, mandats)
Authentification    Discord OAuth2 + JWT
- Structure du projet
centrale-sapd/
-├── client/
-│   ├── src/
-│   │   ├── components/      # Sidebar, cartes de stats, graphiques…
-│   │   ├── pages/           # Accueil, Effectifs, Dispatch, Carte…
-│   │   ├── hooks/
-│   │   ├── lib/
-│   │   └── main.tsx
-│   └── package.json
-├── server/
-│   ├── src/
-│   │   ├── routes/
-│   │   ├── controllers/
-│   │   ├── middlewares/     # auth, permissions par grade
-│   │   └── index.ts
-│   ├── prisma/schema.prisma
-│   └── package.json
-└── README.md
- Modèle de données (aperçu)
Agent : id, matricule, nom, grade, service, heures_de_service
Service : LSPD, SAHP, BCSO
Citoyen : id, nom, date_naissance, téléphone, photo
Casier : citoyen_id, infractions[], date, agent_id
Mandat : citoyen_id, type, motif, statut, émis_par
Rapport : id, titre, contenu, agents[], date
Vehicule : plaque, propriétaire, statut (en circulation / fourrière / volé)
Appel (Dispatch) : id, localisation, priorité, unités_assignées, statut
Infraction : article, description, amende, peine
- Rôles et permissions
Grade    Accès
Rookie    Consultation, rapports, citoyens (lecture)
Officier    + création de casiers, fourrière
Sergent    + dispatch, mandats
Commandement    + gestion des effectifs, planning, spécialités
Admin    Accès complet