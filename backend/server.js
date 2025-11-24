const express = require('express');
const { Pool } = require('pg'); // Remplacez sqlite3 par pg
const bcrypt = require('bcrypt');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Connexion à PostgreSQL via Render (utilisez DATABASE_URL en env var)
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://test_kv1n_user:pkz6hfO34ignpmoA3nHvWWx6N3mbrWN9@dpg-d4i3190dl3ps73a39280-a.oregon-postgres.render.com/test_kv1n',
  ssl: { rejectUnauthorized: false } // Nécessaire pour Render
});

pool.connect((err) => {
  if (err) {
    console.error('Erreur de connexion à PostgreSQL :', err.message);
  } else {
    console.log('✅ Connecté à la base de données PostgreSQL sur Render');
  }
});

// 🔧 Création des tables (exécutée au démarrage)
async function createTables() {
  try {
    // Table patients (corrigé : id SERIAL PRIMARY KEY auto-incrémenté, cinPatient UNIQUE)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS patients (
        id SERIAL PRIMARY KEY,
        cinPatient TEXT UNIQUE NOT NULL,
        prenom TEXT NOT NULL,
        nom TEXT NOT NULL,
        age INTEGER NOT NULL,
        adresse TEXT,
        email TEXT UNIQUE,
        sexe TEXT CHECK (sexe IN ('Homme', 'Femme')),
        telephone TEXT UNIQUE
      );
    `);

    // Table praticiens
    await pool.query(`
      CREATE TABLE IF NOT EXISTS praticiens (
        cinPraticien TEXT PRIMARY KEY,
        nom TEXT NOT NULL,
        prenom TEXT NOT NULL,
        telephone TEXT UNIQUE,
        email TEXT UNIQUE,
        specialite TEXT
      );
    `);

    // Table rendezvous (ajusté : référence à patients.id via un nouveau champ patient_id)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rendezvous (
        idRdv SERIAL PRIMARY KEY,
        patient_id INTEGER NOT NULL,
        cinPraticien TEXT NOT NULL,
        dateHeure TIMESTAMP NOT NULL,
        statut TEXT DEFAULT 'en_attente' CHECK (statut IN ('en_attente', 'confirme', 'annule')),
        idRdvParent INTEGER,
        FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE,
        FOREIGN KEY (cinPraticien) REFERENCES praticiens(cinPraticien) ON DELETE CASCADE,
        FOREIGN KEY (idRdvParent) REFERENCES rendezvous(idRdv)
      );
    `);

    // Table consultations (avec prix)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS consultations (
        idConsult SERIAL PRIMARY KEY,
        idRdv INTEGER NOT NULL,
        dateConsult TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        compteRendu TEXT,
        prix NUMERIC DEFAULT NULL,
        FOREIGN KEY (idRdv) REFERENCES rendezvous(idRdv) ON DELETE CASCADE
      );
    `);

    // Vérifier et ajouter la colonne prix si elle n'existe pas (pour compatibilité)
    try {
      await pool.query("ALTER TABLE consultations ADD COLUMN IF NOT EXISTS prix NUMERIC DEFAULT NULL");
      console.log("✅ Colonne 'prix' gérée dans consultations");
    } catch (alterErr) {
      if (alterErr.code !== '42P07') { // Colonne existe déjà
        console.error("ℹ️ Impossible d'ajouter la colonne 'prix' (déjà existante ou erreur PG)");
      }
    }

    // Table prescriptions
    await pool.query(`
      CREATE TABLE IF NOT EXISTS prescriptions (
        idPrescrire SERIAL PRIMARY KEY,
        idConsult INTEGER NOT NULL,
        typePrescrire TEXT NOT NULL,
        posologie TEXT NOT NULL,
        datePrescrire DATE,
        FOREIGN KEY (idConsult) REFERENCES consultations(idConsult) ON DELETE CASCADE
      );
    `);

    // Table des admins
    await pool.query(`
      CREATE TABLE IF NOT EXISTS admins (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL
      );
    `);

    // Table des utilisateurs
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        isApproved INTEGER DEFAULT 0 -- 0 = non validé, 1 = validé par l'admin
      );
    `);

    // Table des examens (renommé en pluriel pour cohérence)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS examens (
        idExamen SERIAL PRIMARY KEY,
        idConsult INTEGER NOT NULL,
        typeExamen TEXT NOT NULL,
        dateExamen TEXT NOT NULL,
        resultat TEXT,
        FOREIGN KEY (idConsult) REFERENCES consultations(idConsult) ON DELETE CASCADE
      );
    `);

    console.log('✅ Toutes les tables ont été créées (si elles n’existaient pas)');
  } catch (err) {
    console.error('Erreur lors de la création des tables :', err.message);
  }
}

createTables();

// Helper pour les queries async
async function query(sql, params = []) {
  const result = await pool.query(sql, params);
  return result;
}

// Routes CRUD pour patients (version avec recherche intégrée, ajusté pour id auto-incrémenté)
app.get('/patients', async (req, res) => {
  try {
    const { nom = '' } = req.query;
    let sql = 'SELECT * FROM patients WHERE 1=1';
    const params = [];

    if (nom) {
      sql += ' AND LOWER(nom) LIKE $1';
      params.push(`%${nom.toLowerCase()}%`);
    }

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/patients', async (req, res) => {
  try {
    const { cinPatient, prenom, nom, age, adresse, email, sexe, telephone } = req.body;
    const result = await query(
      `INSERT INTO patients (cinPatient, prenom, nom, age, adresse, email, sexe, telephone) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [cinPatient, prenom, nom, age, adresse, email, sexe, telephone]
    );
    res.status(201).json({ id: result.rows[0].id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/patients/:id', async (req, res) => {
  try {
    const { cinPatient, prenom, nom, age, adresse, email, sexe, telephone } = req.body;
    const { id } = req.params;
    const result = await query(
      `UPDATE patients SET cinPatient=$1, prenom=$2, nom=$3, age=$4, adresse=$5, email=$6, sexe=$7, telephone=$8 WHERE id=$9 RETURNING *`,
      [cinPatient, prenom, nom, age, adresse, email, sexe, telephone, id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Patient non trouvé" });
    res.json({ modified: result.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/patients/:id', async (req, res) => {
  try {
    const result = await query(`DELETE FROM patients WHERE id=$1`, [req.params.id]);
    res.json({ deleted: result.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Route GET : Lister les utilisateurs en attente de validation
app.get('/users/pending', async (req, res) => {
  try {
    const result = await query('SELECT * FROM users WHERE isApproved = 0');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Route PUT : Valider un utilisateur (autoriser l'accès)
app.put('/users/:id/approve', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query('UPDATE users SET isApproved = 1 WHERE id = $1 RETURNING *', [id]);
    if (result.rowCount === 0) return res.status(404).json({ error: "Utilisateur non trouvé" });
    res.json({ message: "Utilisateur validé avec succès" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Route DELETE : Refuser/supprimer un utilisateur en attente
app.delete('/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query('DELETE FROM users WHERE id = $1', [id]);
    if (result.rowCount === 0) return res.status(404).json({ error: "Utilisateur non trouvé" });
    res.json({ message: "Utilisateur supprimé" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Routes pour praticiens
app.get('/praticiens', async (req, res) => {
  try {
    const result = await query('SELECT * FROM praticiens');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/praticiens', async (req, res) => {
  try {
    const { cinPraticien, nom, prenom, telephone, email, specialite } = req.body;
    const result = await query(
      `INSERT INTO praticiens (cinPraticien, nom, prenom, telephone, email, specialite)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [cinPraticien, nom, prenom, telephone, email, specialite]
    );
    res.status(201).json({ message: 'Praticien ajouté' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/praticiens/:cinPraticien', async (req, res) => {
  try {
    const { nom, prenom, telephone, email, specialite } = req.body;
    const { cinPraticien } = req.params;
    const result = await query(
      `UPDATE praticiens SET nom=$1, prenom=$2, telephone=$3, email=$4, specialite=$5 WHERE cinPraticien=$6 RETURNING *`,
      [nom, prenom, telephone, email, specialite, cinPraticien]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Praticien non trouvé" });
    res.status(200).json({ message: 'Praticien mis à jour' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/praticiens/:cinPraticien', async (req, res) => {
  try {
    const result = await query(`DELETE FROM praticiens WHERE cinPraticien = $1`, [req.params.cinPraticien]);
    res.status(200).json({ message: 'Praticien supprimé' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Routes pour rendezvous (ajusté pour patient_id)
app.get('/rendezvous', async (req, res) => {
  try {
    const result = await query(`
      SELECT r.*, p.cinPatient, p.nom as patient_nom, p.prenom as patient_prenom 
      FROM rendezvous r 
      LEFT JOIN patients p ON r.patient_id = p.id
    `);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/rendezvous', async (req, res) => {
  try {
    const { patient_id, cinPraticien, dateHeure, statut = 'en_attente', idRdvParent = null } = req.body;
    const result = await query(
      `INSERT INTO rendezvous (patient_id, cinPraticien, dateHeure, statut, idRdvParent)
       VALUES ($1, $2, $3, $4, $5) RETURNING idRdv`,
      [patient_id, cinPraticien, dateHeure, statut, idRdvParent]
    );
    res.json({ id: result.rows[0].idRdv });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/rendezvous/:idRdv', async (req, res) => {
  try {
    const { patient_id, cinPraticien, dateHeure, statut, idRdvParent } = req.body;
    const result = await query(
      `UPDATE rendezvous SET patient_id=$1, cinPraticien=$2, dateHeure=$3, statut=$4, idRdvParent=$5 WHERE idRdv=$6 RETURNING *`,
      [patient_id, cinPraticien, dateHeure, statut, idRdvParent, req.params.idRdv]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Rendez-vous non trouvé" });
    res.json({ message: 'Rendez-vous mis à jour' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/rendezvous/:idRdv', async (req, res) => {
  try {
    const result = await query(`DELETE FROM rendezvous WHERE idRdv = $1`, [req.params.idRdv]);
    res.json({ message: 'Rendez-vous supprimé' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Route POST : Connexion utilisateur (corrigé : isApproved)
app.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await query('SELECT * FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: 'Utilisateur non trouvé' });
    if (!user.isApproved) return res.status(403).json({ error: 'Compte en attente de validation' });

    const match = await bcrypt.compare(password, user.password);
    if (match) {
      const { password: _, ...safeUser } = user;
      res.json({ message: 'Connexion réussie', user: safeUser });
    } else {
      res.status(401).json({ error: 'Mot de passe incorrect' });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Route POST : Inscription utilisateur (non validé)
app.post('/register', async (req, res) => {
  try {
    const { email, password } = req.body;
    const hashed = await bcrypt.hash(password, 10);

    const result = await query('INSERT INTO users (email, password) VALUES ($1, $2) RETURNING *', [email, hashed]);
    res.json({ message: 'Compte créé. En attente de validation par un administrateur.' });
  } catch (err) {
    if (err.code === '23505') {
      res.status(400).json({ error: 'Utilisateur déjà existant' });
    } else {
      res.status(500).json({ error: err.message });
    }
  }
});

// Route pour ajouter un admin
app.post('/admins', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: "Email et mot de passe requis" });

    // Vérifier le nombre d'admins (max 3)
    const countResult = await query('SELECT COUNT(*) as count FROM admins');
    if (countResult.rows[0].count >= 3) return res.status(400).json({ error: "Nombre maximum d'administrateurs atteint (3)" });

    // Vérifier si l'email existe déjà
    const adminResult = await query('SELECT * FROM admins WHERE email = $1', [email]);
    if (adminResult.rows.length > 0) return res.status(400).json({ error: "Cet email existe déjà." });

    // Hash du mot de passe
    const hashed = await bcrypt.hash(password, 10);
    const result = await query('INSERT INTO admins (email, password) VALUES ($1, $2) RETURNING id, email', [email, hashed]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      res.status(400).json({ error: "Cet email existe déjà." });
    } else {
      res.status(500).json({ error: err.message });
    }
  }
});

// Route POST : Authentification admin
app.post('/admins/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const result = await query('SELECT * FROM admins WHERE email = $1', [email]);
    const admin = result.rows[0];
    if (!admin) return res.status(401).json({ error: "Admin non trouvé" });

    const match = await bcrypt.compare(password, admin.password);
    if (match) {
      res.status(200).json({ message: "Connexion admin réussie", admin: { id: admin.id, email: admin.email } });
    } else {
      res.status(401).json({ error: "Mot de passe incorrect" });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Liste de tous les admins
app.get('/admins', async (req, res) => {
  try {
    const result = await query('SELECT id, email FROM admins');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Liste de tous les utilisateurs
app.get('/users', async (req, res) => {
  try {
    const result = await query('SELECT id, email, isApproved FROM users');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Supprimer un administrateur par son id
app.delete('/admins/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query('DELETE FROM admins WHERE id = $1', [id]);
    if (result.rowCount === 0) return res.status(404).json({ error: "Admin non trouvé" });
    res.json({ message: "Admin supprimé" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Supprimer un utilisateur par son id (général)
app.delete('/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query('DELETE FROM users WHERE id = $1', [id]);
    if (result.rowCount === 0) return res.status(404).json({ error: "Utilisateur non trouvé" });
    res.json({ message: "Utilisateur supprimé" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Routes pour consultations
app.get('/consultations', async (req, res) => {
  try {
    const result = await query('SELECT * FROM consultations');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/consultations', async (req, res) => {
  try {
    const { idRdv, dateConsult, compteRendu, prix } = req.body;
    const result = await query(
      `INSERT INTO consultations (idRdv, dateConsult, compteRendu, prix)
       VALUES ($1, $2, $3, $4) RETURNING idConsult`,
      [idRdv, dateConsult || new Date().toISOString(), compteRendu || '', prix || null]
    );
    res.status(201).json({ id: result.rows[0].idConsult });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/consultations/:idConsult', async (req, res) => {
  try {
    const { idRdv, dateConsult, compteRendu, prix } = req.body;
    const { idConsult } = req.params;
    const result = await query(
      `UPDATE consultations
       SET idRdv = $1, dateConsult = $2, compteRendu = $3, prix = $4
       WHERE idConsult = $5 RETURNING *`,
      [idRdv, dateConsult, compteRendu, prix, idConsult]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: "Consultation non trouvée" });
    res.json({ modified: result.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/consultations/:idConsult', async (req, res) => {
  try {
    const result = await query(`DELETE FROM consultations WHERE idConsult = $1`, [req.params.idConsult]);
    res.json({ deleted: result.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Recherche avancée pour consultations
app.get('/consultations/search', async (req, res) => {
  try {
    const { patient, praticien, date, compteRendu } = req.query;

    let sql = `
      SELECT c.*, c.prix FROM consultations c
      LEFT JOIN rendezvous r ON c.idRdv = r.idRdv
      LEFT JOIN patients p ON r.patient_id = p.id
      LEFT JOIN praticiens pr ON r.cinPraticien = pr.cinPraticien
      WHERE 1=1
    `;
    let params = [];
    let paramIndex = 1;

    if (patient) {
      sql += ` AND (p.nom LIKE $${paramIndex} OR p.prenom LIKE $${paramIndex + 1})`;
      params.push(`%${patient}%`, `%${patient}%`);
      paramIndex += 2;
    }
    if (praticien) {
      sql += ` AND (pr.nom LIKE $${paramIndex} OR pr.prenom LIKE $${paramIndex + 1})`;
      params.push(`%${praticien}%`, `%${praticien}%`);
      paramIndex += 2;
    }
    if (date) {
      sql += ` AND date(c.dateConsult) = date($${paramIndex})`;
      params.push(date);
      paramIndex++;
    }
    if (compteRendu) {
      sql += ` AND c.compteRendu LIKE $${paramIndex}`;
      params.push(`%${compteRendu}%`);
      paramIndex++;
    }

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Routes pour prescriptions
app.get('/prescriptions', async (req, res) => {
  try {
    const result = await query('SELECT * FROM prescriptions');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/prescriptions', async (req, res) => {
  try {
    const { idConsult, typePrescrire, posologie, datePrescrire } = req.body;
    const result = await query(
      `INSERT INTO prescriptions (idConsult, typePrescrire, posologie, datePrescrire) VALUES ($1, $2, $3, $4) RETURNING idPrescrire`,
      [idConsult, typePrescrire, posologie, datePrescrire]
    );
    res.status(201).json({ id: result.rows[0].idPrescrire });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/prescriptions/:idPrescrire', async (req, res) => {
  try {
    const { idConsult, typePrescrire, posologie, datePrescrire } = req.body;
    const { idPrescrire } = req.params;
    const result = await query(
      `UPDATE prescriptions SET idConsult=$1, typePrescrire=$2, posologie=$3, datePrescrire=$4 WHERE idPrescrire=$5 RETURNING *`,
      [idConsult, typePrescrire, posologie, datePrescrire, idPrescrire]
    );
    res.json({ modified: result.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/prescriptions/:idPrescrire', async (req, res) => {
  try {
    const result = await query(`DELETE FROM prescriptions WHERE idPrescrire=$1`, [req.params.idPrescrire]);
    res.json({ deleted: result.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Routes pour examens (cohérent avec table 'examens')
app.get('/examens', async (req, res) => {
  try {
    const result = await query('SELECT * FROM examens');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/examens', async (req, res) => {
  try {
    const { idConsult, typeExamen, dateExamen, resultat } = req.body;
    const result = await query(
      `INSERT INTO examens (idConsult, typeExamen, dateExamen, resultat) VALUES ($1, $2, $3, $4) RETURNING idExamen`,
      [idConsult, typeExamen, dateExamen, resultat]
    );
    res.status(201).json({ id: result.rows[0].idExamen });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/examens/:idExamen', async (req, res) => {
  try {
    const { idConsult, typeExamen, dateExamen, resultat } = req.body;
    const { idExamen } = req.params;
    const result = await query(
      `UPDATE examens SET idConsult=$1, typeExamen=$2, dateExamen=$3, resultat=$4 WHERE idExamen=$5 RETURNING *`,
      [idConsult, typeExamen, dateExamen, resultat, idExamen]
    );
    res.json({ modified: result.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/examens/:idExamen', async (req, res) => {
  try {
    const result = await query(`DELETE FROM examens WHERE idExamen=$1`, [req.params.idExamen]);
    res.json({ deleted: result.rowCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Mettre à jour un rendez-vous et créer une consultation si confirmé (corrigé pour PG)
app.put('/rendezvous/:id', async (req, res) => {
  const client = await pool.connect(); // Utiliser une transaction pour cohérence
  try {
    await client.query('BEGIN');
    const { statut } = req.body;
    const idRdv = req.params.id;

    // Mettre à jour le rendez-vous
    const updateResult = await client.query('UPDATE rendezvous SET statut = $1 WHERE idRdv = $2 RETURNING *', [statut, idRdv]);
    if (updateResult.rowCount === 0) {
      throw new Error("Rendez-vous non trouvé");
    }

    // Si confirmé, ajouter dans consultations si pas déjà présent
    if (statut === 'confirme') {
      const existsResult = await client.query('SELECT * FROM consultations WHERE idRdv = $1', [idRdv]);
      if (existsResult.rows.length === 0) {
        // Récupérer les infos du rendez-vous
        const rdvResult = await client.query('SELECT * FROM rendezvous WHERE idRdv = $1', [idRdv]);
        const rdv = rdvResult.rows[0];
        if (rdv) {
          await client.query(
            'INSERT INTO consultations (idRdv, dateConsult, compteRendu) VALUES ($1, $2, $3)',
            [rdv.idRdv, rdv.dateHeure, '']
          );
        }
      }
    }

    await client.query('COMMIT');
    res.json({ message: 'Rendez-vous mis à jour' });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// Démarrer serveur
app.listen(PORT, () => {
  console.log(`🚀 API démarrée et prête à l'utilisation sur le port ${PORT}`);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM reçu, fermeture de la connexion PG...');
  await pool.end();
  process.exit(0);
});
