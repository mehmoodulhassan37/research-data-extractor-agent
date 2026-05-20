// State Management
const state = {
    records: [],
    activeTab: 'all',
    filterText: '',
    profile: {
        name: 'Nighat Javed',
        email: '',
        orcid: '',
        affiliation: 'Aga Khan University'
    }
};

// DOM Elements
const els = {
    authorInput: document.getElementById('author-name'),
    emailInput: document.getElementById('author-email'),
    orcidInput: document.getElementById('author-orcid'),
    affiliationInput: document.getElementById('affiliation'),
    btnSearch: document.getElementById('btn-search'),
    btnExport: document.getElementById('btn-export'),
    table: document.getElementById('results-table'),
    tableBody: document.querySelector('#results-table tbody'),
    tableSection: document.getElementById('table-section'),
    emptyPlaceholder: document.getElementById('empty-placeholder'),
    loadingSpinner: document.getElementById('loading-spinner'),
    loadingText: document.getElementById('loading-text'),
    progressBar: document.getElementById('progress-bar'),
    errorMsg: document.getElementById('error-msg'),
    tableSearch: document.getElementById('table-search'),
    statTotal: document.getElementById('stat-total'),
    statVerified: document.getElementById('stat-verified'),
    statReview: document.getElementById('stat-review'),
    statExcluded: document.getElementById('stat-excluded'),
    tabAll: document.getElementById('tab-all'),
    tabVerified: document.getElementById('tab-verified'),
    tabReview: document.getElementById('tab-review'),
    tabExcluded: document.getElementById('tab-excluded')
};

// Event Listeners
document.addEventListener('DOMContentLoaded', () => {
    els.btnSearch.addEventListener('click', startHarvesting);
    els.btnExport.addEventListener('click', triggerExport);
    setupInlineEditing();
});

// Switch Tab logic
function switchTab(tabName) {
    state.activeTab = tabName;
    
    // Update active tab styles
    [els.tabAll, els.tabVerified, els.tabReview, els.tabExcluded].forEach(tab => {
        if (tab) tab.classList.remove('active');
    });
    
    const activeBtn = document.getElementById(`tab-${tabName}`);
    if (activeBtn) activeBtn.classList.add('active');
    
    renderTable();
}

// Filter table live search
function filterTable() {
    state.filterText = els.tableSearch.value.toLowerCase().trim();
    renderTable();
}

// Update status indicators
function updateStats() {
    const total = state.records.length;
    const verified = state.records.filter(r => r.verificationStatus === 'Verified').length;
    const review = state.records.filter(r => r.verificationStatus === 'NeedsManualReview').length;
    const excluded = state.records.filter(r => r.verificationStatus === 'Excluded').length;
    
    els.statTotal.textContent = total;
    els.statVerified.textContent = verified;
    els.statReview.textContent = review;
    els.statExcluded.textContent = excluded;
}

// Helper: Levenshtein distance for fuzzy title matching
function getLevenshteinDistance(a, b) {
    const matrix = [];
    for (let i = 0; i <= b.length; i++) matrix[i] = [i];
    for (let j = 0; j <= a.length; j++) matrix[0][j] = j;
    for (let i = 1; i <= b.length; i++) {
        for (let j = 1; j <= a.length; j++) {
            if (b.charAt(i - 1) === a.charAt(j - 1)) {
                matrix[i][j] = matrix[i - 1][j - 1];
            } else {
                matrix[i][j] = Math.min(
                    matrix[i - 1][j - 1] + 1, // substitution
                    matrix[i][j - 1] + 1,     // insertion
                    matrix[i - 1][j] + 1      // deletion
                );
            }
        }
    }
    return matrix[b.length][a.length];
}

// Helper: Normalize string for comparison
function cleanString(str) {
    return (str || '').toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Helper: Standardize name to initials format
function formatNameInitials(fullName) {
    if (!fullName) return '';
    const parts = fullName.trim().replace(/\s+/g, ' ').split(' ');
    if (parts.length < 2) return fullName;
    const last = parts.pop();
    const initials = parts.map(p => p[0]).join('');
    return `${last} ${initials}`;
}

// --- HARVESTING ORCHESTRATION ---
async function startHarvesting() {
    const authorName = els.authorInput.value.trim();
    if (!authorName) {
        showError('Target author name is required.');
        return;
    }
    
    state.profile = {
        name: authorName,
        email: els.emailInput.value.trim().toLowerCase(),
        orcid: els.orcidInput.value.trim(),
        affiliation: els.affiliationInput.value.trim()
    };
    
    // UI Reset
    hideError();
    els.emptyPlaceholder.classList.add('hidden');
    els.table.classList.add('hidden');
    els.loadingSpinner.classList.remove('hidden');
    els.btnSearch.disabled = true;
    els.btnExport.disabled = true;
    updateProgress(10, 'Initializing search profile...');
    
    state.records = [];
    
    try {
        // Parallel queries with try-catch boundaries
        updateProgress(20, 'Querying OpenAlex database...');
        const openAlexWorks = await fetchOpenAlex(state.profile);
        
        updateProgress(50, 'Querying PubMed (NCBI) database...');
        const pubMedWorks = await fetchPubMed(state.profile);
        
        updateProgress(80, 'Querying CrossRef metadata...');
        const crossRefWorks = await fetchCrossRef(state.profile);
        
        updateProgress(90, 'Deduplicating & scoring records...');
        const allWorks = [...openAlexWorks, ...pubMedWorks, ...crossRefWorks];
        const deduplicated = deduplicateWorks(allWorks);
        
        state.records = scoreAndValidate(deduplicated, state.profile);
        
        updateProgress(100, 'Rendering workbench...');
        renderTable();
        updateStats();
        
        els.loadingSpinner.classList.add('hidden');
        if (state.records.length > 0) {
            els.table.classList.remove('hidden');
            els.btnExport.disabled = false;
        } else {
            els.emptyPlaceholder.classList.remove('hidden');
        }
    } catch (err) {
        showError(`Harvesting encountered issues: ${err.message}`);
        els.loadingSpinner.classList.add('hidden');
        els.emptyPlaceholder.classList.remove('hidden');
    } finally {
        els.btnSearch.disabled = false;
    }
}

function updateProgress(percentage, text) {
    els.progressBar.style.width = `${percentage}%`;
    els.loadingText.textContent = text;
}

// --- DEDUPLICATION ENGINE ---
function deduplicateWorks(works) {
    const unique = [];
    
    for (const work of works) {
        const titleClean = cleanString(work.title);
        if (!titleClean) continue;
        
        let existing = null;
        
        // 1. Match by DOI if present
        if (work.doi) {
            existing = unique.find(u => u.doi && u.doi.toLowerCase() === work.doi.toLowerCase());
        }
        
        // 2. Fuzzy Title matching if no DOI match
        if (!existing) {
            existing = unique.find(u => {
                const uTitleClean = cleanString(u.title);
                const distance = getLevenshteinDistance(titleClean, uTitleClean);
                const maxLength = Math.max(titleClean.length, uTitleClean.length);
                const similarity = (maxLength - distance) / maxLength;
                return similarity > 0.90;
            });
        }
        
        if (existing) {
            // Merge metadata records, keeping the richest data fields
            if (!existing.doi && work.doi) existing.doi = work.doi;
            if (!existing.pmid && work.pmid) existing.pmid = work.pmid;
            if (!existing.journal || existing.journal === 'N/A') existing.journal = work.journal;
            if (!existing.month && work.month) existing.month = work.month;
            if (!existing.year && work.year) existing.year = work.year;
            if (existing.authors.length < work.authors.length) existing.authors = work.authors;
            if (work.emails && work.emails.length > 0) {
                existing.emails = [...new Set([...(existing.emails || []), ...work.emails])];
            }
            if (work.affiliations && work.affiliations.length > 0) {
                existing.affiliations = [...new Set([...(existing.affiliations || []), ...work.affiliations])];
            }
            // Combine source tracking
            const sources = new Set([...existing.sources.split(', '), ...work.sources.split(', ')]);
            existing.sources = Array.from(sources).join(', ');
        } else {
            unique.push(work);
        }
    }
    return unique;
}

// --- SCORING & DISAMBIGUATION ENGINE ---
function scoreAndValidate(works, profile) {
    const targetNorm = cleanString(profile.name);
    const targetInitials = formatNameInitials(profile.name).toLowerCase();
    const affilKeyword = cleanString(profile.affiliation);
    
    // Subject criteria
    const healthKeywords = ['nurs', 'midwifer', 'health', 'clinical', 'care', 'patient', 'hospital', 'medical', 'treat', 'education', 'study', 'cohort', 'trial', 'review', 'prevent'];
    const exclusionKeywords = ['physics', 'quantum', 'chemical', 'inorganic', 'metallurgy', 'silicon', 'semiconductor', 'battery', 'astronomy', 'geology'];

    return works.map(work => {
        let score = 0;
        const reasons = [];
        
        // 1. Author Name Match Checking
        let matchedAuthorIndex = -1;
        const authorMatch = work.authors.some((author, index) => {
            const authClean = cleanString(author);
            const authInitials = formatNameInitials(author).toLowerCase();
            
            if (authClean.includes(targetNorm) || targetNorm.includes(authClean) || authInitials === targetInitials) {
                matchedAuthorIndex = index;
                return true;
            }
            return false;
        });

        if (authorMatch) {
            score += 20;
            reasons.push('Name Match');
        } else {
            // Target author name not in author list
            return {
                ...work,
                score: 0,
                verificationStatus: 'Excluded',
                verificationNotes: 'Target author name mismatch.',
                targetIndex: -1,
                role: 'Secondary (Co-author)'
            };
        }

        // 2. Email Address verification
        if (profile.email && work.emails && work.emails.length > 0) {
            const hasEmailMatch = work.emails.some(email => email.toLowerCase() === profile.email);
            if (hasEmailMatch) {
                score += 50;
                reasons.push('Email Verified');
            }
        }

        // 3. ORCID verification (If retrieved by OpenAlex or CrossRef)
        if (profile.orcid && work.orcids && work.orcids.length > 0) {
            const cleanOrcid = profile.orcid.replace(/[^0-9X]/gi, '');
            const hasOrcidMatch = work.orcids.some(orcid => orcid.replace(/[^0-9X]/gi, '') === cleanOrcid);
            if (hasOrcidMatch) {
                score += 60;
                reasons.push('ORCID Match');
            }
        }

        // 4. Institutional Affiliation Match
        if (affilKeyword && work.affiliations && work.affiliations.length > 0) {
            const hasAffil = work.affiliations.some(aff => cleanString(aff).includes(affilKeyword));
            if (hasAffil) {
                score += 30;
                reasons.push('Affiliation Match');
            }
        }

        // 5. Subject Check heuristic
        const titleClean = cleanString(work.title);
        const hasHealthKeyword = healthKeywords.some(kw => titleClean.includes(kw));
        const hasExclusionKeyword = exclusionKeywords.some(kw => titleClean.includes(kw));
        
        if (hasHealthKeyword) {
            score += 15;
            reasons.push('Relevant Subject');
        }
        if (hasExclusionKeyword) {
            score -= 40;
            reasons.push('Out-of-Scope Field');
        }

        // Determine Validation Level
        let status = 'NeedsManualReview';
        if (score >= 50) {
            status = 'Verified';
        } else if (score < 20) {
            status = 'Excluded';
        }

        // Detect Authorship Role
        let role = 'Secondary (Co-author)';
        if (matchedAuthorIndex === 0) {
            role = 'Primary (First Author)';
        } else if (work.isCorresponding) {
            role = (matchedAuthorIndex === 0) ? 'Primary & Corresponding' : 'Corresponding Author';
        }

        return {
            ...work,
            score: score,
            verificationStatus: status,
            verificationNotes: reasons.join(', ') || 'No positive signals',
            targetIndex: matchedAuthorIndex,
            role: role
        };
    });
}

// --- API LAYER: OPENALEX ---
async function fetchOpenAlex(profile) {
    try {
        // Step 1: Find OpenAlex ID
        const searchName = encodeURIComponent(profile.name);
        const authorUrl = `https://api.openalex.org/authors?search=${searchName}`;
        const res = await fetch(authorUrl);
        if (!res.ok) return [];
        const data = await res.json();
        
        if (!data.results || data.results.length === 0) return [];
        
        // Select author based on affiliation best match
        let author = data.results[0];
        if (profile.affiliation) {
            const kw = profile.affiliation.toLowerCase();
            const best = data.results.find(a => 
                a.last_known_institution && 
                a.last_known_institution.display_name.toLowerCase().includes(kw)
            );
            if (best) author = best;
        }
        
        const authorId = author.id;
        
        // Step 2: Fetch Works
        const worksUrl = `https://api.openalex.org/works?filter=author.id:${authorId}&per_page=100`;
        const worksRes = await fetch(worksUrl);
        if (!worksRes.ok) return [];
        const worksData = await worksRes.json();
        
        return (worksData.results || []).map(w => {
            const authors = (w.authorships || []).map(a => a.author.display_name);
            const orcids = (w.authorships || []).map(a => a.author.orcid).filter(o => o);
            const affiliations = (w.authorships || []).flatMap(a => (a.institutions || []).map(i => i.display_name));
            
            // Try extracting emails from OpenAlex's author affiliations or corresponding field
            const emails = [];
            
            // Authorship correlation checks
            let isCorresponding = false;
            const targetIndex = authors.findIndex(a => a.toLowerCase().includes(profile.name.toLowerCase().split(' ').pop()));
            if (targetIndex !== -1 && w.authorships && w.authorships[targetIndex]) {
                isCorresponding = w.authorships[targetIndex].is_corresponding || false;
            }
            
            // Extract Year & Month
            const pubDate = new Date(w.publication_date);
            const year = w.publication_year || pubDate.getFullYear() || '';
            const month = pubDate.toLocaleString('en-US', { month: 'short' }) || '';

            return {
                title: w.title || 'Untitled',
                authors: authors,
                journal: w.primary_location?.source?.display_name || 'Unknown Journal',
                year: year,
                month: month,
                doi: w.doi ? w.doi.replace('https://doi.org/', '') : '',
                url: w.doi || w.primary_location?.landing_page_url || '',
                sources: 'OpenAlex',
                emails: emails,
                orcids: orcids,
                affiliations: affiliations,
                isCorresponding: isCorresponding,
                pmid: w.ids?.pmid ? w.ids.pmid.replace('https://pubmed.ncbi.nlm.nih.gov/', '') : ''
            };
        });
    } catch (e) {
        console.error('OpenAlex error:', e);
        return [];
    }
}

// --- API LAYER: PUBMED ---
async function fetchPubMed(profile) {
    try {
        const parts = profile.name.split(' ');
        const lastName = parts[parts.length - 1];
        const initials = parts.slice(0, -1).map(p => p[0]).join('');
        
        // ("Javed N"[Author] OR "Nighat Javed"[Author]) AND ("Aga Khan"[Affiliation])
        let query = `("${lastName} ${initials}"[Author] OR "${profile.name}"[Author])`;
        if (profile.affiliation) {
            query += ` AND ("${profile.affiliation}"[Affiliation])`;
        }
        
        const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(query)}&retmode=json&retmax=100`;
        const searchRes = await fetch(searchUrl);
        if (!searchRes.ok) return [];
        const searchData = await searchRes.json();
        
        const idList = searchData.esearchresult?.idlist || [];
        if (idList.length === 0) return [];
        
        const summaryUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${idList.join(',')}&retmode=json`;
        const summaryRes = await fetch(summaryUrl);
        if (!summaryRes.ok) return [];
        const summaryData = await summaryRes.json();
        
        const results = [];
        for (const id of idList) {
            const doc = summaryData.result?.[id];
            if (!doc) continue;
            
            const authors = (doc.authors || []).map(a => a.name);
            
            // Extract DOI and PMID
            let doi = '';
            (doc.articleids || []).forEach(aid => {
                if (aid.idtype === 'doi') doi = aid.value;
            });
            
            const pubDate = doc.pubdate || '';
            const year = pubDate.split(' ')[0] || '';
            const month = pubDate.split(' ')[1] || '';
            
            // Extract emails and affiliations if listed
            const emails = [];
            const affiliations = [];
            
            // Add emails and affiliations from document if we can parse it
            // NCBI esummary includes author affiliations occasionally
            if (doc.authors) {
                doc.authors.forEach(a => {
                    if (a.affiliation) {
                        affiliations.push(a.affiliation);
                        if (a.affiliation.includes('@')) {
                            const words = a.affiliation.split(' ');
                            const email = words.find(w => w.includes('@'));
                            if (email) emails.push(email.replace(/[\(\)\,\;\.]/g, '').trim());
                        }
                    }
                });
            }
            
            results.push({
                title: doc.title || 'Untitled',
                authors: authors,
                journal: doc.source || 'Unknown Journal',
                year: year,
                month: month,
                doi: doi,
                url: doi ? `https://doi.org/${doi}` : `https://pubmed.ncbi.nlm.nih.gov/${id}`,
                sources: 'PubMed',
                emails: emails,
                affiliations: affiliations,
                pmid: id
            });
        }
        return results;
    } catch (e) {
        console.error('PubMed error:', e);
        return [];
    }
}

// --- API LAYER: CROSSREF ---
async function fetchCrossRef(profile) {
    try {
        let query = `query.author=${encodeURIComponent(profile.name)}`;
        if (profile.affiliation) {
            query += `&query.affiliation=${encodeURIComponent(profile.affiliation)}`;
        }
        
        const url = `https://api.crossref.org/works?${query}&rows=50`;
        const res = await fetch(url);
        if (!res.ok) return [];
        const data = await res.json();
        
        const items = data.message?.items || [];
        return items.map(item => {
            const title = item.title?.[0] || 'Untitled';
            const journal = item['container-title']?.[0] || 'Unknown Journal';
            
            const authors = (item.author || []).map(a => `${a.given || ''} ${a.family || ''}`.trim());
            const affiliations = (item.author || []).flatMap(a => (a.affiliation || []).map(i => i.name));
            
            // Try extracting emails from affiliations
            const emails = [];
            affiliations.forEach(aff => {
                if (aff.includes('@')) {
                    const match = aff.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/);
                    if (match) emails.push(match[0]);
                }
            });

            const dateParts = item.published?.['date-parts']?.[0] || [];
            const year = dateParts[0] || '';
            const monthVal = dateParts[1] || '';
            const month = monthVal ? new Date(2000, monthVal - 1).toLocaleString('en-US', { month: 'short' }) : '';
            
            return {
                title: title,
                authors: authors,
                journal: journal,
                year: year,
                month: month,
                doi: item.DOI || '',
                url: item.URL || (item.DOI ? `https://doi.org/${item.DOI}` : ''),
                sources: 'CrossRef',
                emails: emails,
                affiliations: affiliations,
                pmid: ''
            };
        });
    } catch (e) {
        console.error('CrossRef error:', e);
        return [];
    }
}

// --- RENDERING & UI UPDATES ---
function renderTable() {
    let filtered = state.records;
    
    // Apply Active Tab filter
    if (state.activeTab === 'verified') {
        filtered = filtered.filter(r => r.verificationStatus === 'Verified');
    } else if (state.activeTab === 'review') {
        filtered = filtered.filter(r => r.verificationStatus === 'NeedsManualReview');
    } else if (state.activeTab === 'excluded') {
        filtered = filtered.filter(r => r.verificationStatus === 'Excluded');
    }
    
    // Apply Search Input filter
    if (state.filterText) {
        filtered = filtered.filter(r => 
            (r.title && r.title.toLowerCase().includes(state.filterText)) ||
            (r.journal && r.journal.toLowerCase().includes(state.filterText)) ||
            r.authors.some(a => a.toLowerCase().includes(state.filterText))
        );
    }
    
    const tbody = els.tableBody;
    tbody.innerHTML = '';
    
    if (filtered.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:3rem;">No publications match the current filters.</td></tr>`;
        return;
    }
    
    filtered.forEach((row, idx) => {
        const tr = document.createElement('tr');
        tr.dataset.index = state.records.indexOf(row); // Keep pointer to original record
        
        // Highlight logic for Target Author
        const authorsHtml = row.authors.map((author, aIdx) => {
            const isTarget = aIdx === row.targetIndex;
            const className = isTarget ? 'bold-author' : 'regular-author';
            return `<span class="${className}" data-author-index="${aIdx}">${author}</span>`;
        }).join(', ');
        
        // Verification badge
        let badgeClass = 'badge-low';
        if (row.verificationStatus === 'Verified') badgeClass = 'badge-verified';
        else if (row.verificationStatus === 'NeedsManualReview') badgeClass = 'badge-review';
        else if (row.verificationStatus === 'Excluded') badgeClass = 'badge-excluded';
        
        tr.innerHTML = `
            <td>${idx + 1}</td>
            <td style="font-weight:600;font-family:var(--font-heading);">${row.score || 0} pts</td>
            <td>
                <span class="badge ${badgeClass}" onclick="cycleStatus(${state.records.indexOf(row)})" style="cursor:pointer;" title="Click to change status">
                    ${row.verificationStatus}
                </span>
            </td>
            <td class="editable" data-field="title">${row.title}</td>
            <td>${authorsHtml}</td>
            <td class="editable" data-field="journal">${row.journal}</td>
            <td class="editable" data-field="year">${row.year}</td>
            <td class="editable" data-field="role">${row.role}</td>
            <td style="text-align:center;">
                ${row.doi ? `<a href="https://doi.org/${row.doi}" target="_blank" title="View Article" class="btn btn-secondary" style="padding:4px 8px;font-size:0.75rem;">Link</a>` : `<a href="${row.url}" target="_blank" title="View Source" class="btn btn-secondary" style="padding:4px 8px;font-size:0.75rem;">Source</a>`}
            </td>
        `;
        tbody.appendChild(tr);
    });
    
    setupAuthorToggles();
}

// --- INTERACTIVE FEATURES & EDITS ---

// 1. Cycle Verification Status manually
function cycleStatus(index) {
    const statuses = ['Verified', 'NeedsManualReview', 'Excluded'];
    const current = state.records[index].verificationStatus;
    let nextIndex = (statuses.indexOf(current) + 1) % statuses.length;
    
    state.records[index].verificationStatus = statuses[nextIndex];
    renderTable();
    updateStats();
}

// 2. Click author name to toggle target highlights
function setupAuthorToggles() {
    document.querySelectorAll('.regular-author, .bold-author').forEach(element => {
        element.addEventListener('click', (e) => {
            const tr = e.target.closest('tr');
            const recordIndex = parseInt(tr.dataset.index);
            const authorIndex = parseInt(e.target.dataset.authorIndex);
            
            const record = state.records[recordIndex];
            record.targetIndex = authorIndex;
            
            // Recalculate role based on new index
            if (authorIndex === 0) {
                record.role = 'Primary (First Author)';
            } else {
                record.role = 'Secondary (Co-author)';
            }
            
            renderTable();
        });
    });
}

// 3. Double Click Inline Editor
function setupInlineEditing() {
    els.tableBody.addEventListener('dblclick', (e) => {
        const cell = e.target.closest('.editable');
        if (!cell) return;
        
        const field = cell.dataset.field;
        const tr = cell.closest('tr');
        const recordIndex = parseInt(tr.dataset.index);
        const record = state.records[recordIndex];
        
        const currentVal = record[field] || '';
        
        const input = document.createElement('input');
        input.type = 'text';
        input.value = currentVal;
        input.className = 'editor-input';
        
        cell.innerHTML = '';
        cell.appendChild(input);
        input.focus();
        
        // Save logic
        const saveEdit = () => {
            const newVal = input.value.trim();
            record[field] = newVal;
            renderTable();
        };
        
        input.addEventListener('blur', saveEdit);
        input.addEventListener('keydown', (keyEvt) => {
            if (keyEvt.key === 'Enter') saveEdit();
            if (keyEvt.key === 'Escape') renderTable(); // Cancel
        });
    });
}

// --- EXPORT TO EXCEL ---
function triggerExport() {
    if (state.records.length === 0) return;
    
    // Format dataset to Schema specifications
    const exportRows = state.records.map((r, idx) => {
        // Formatted Author List marking target
        const formattedAuthors = r.authors.map((author, aIdx) => {
            if (aIdx === r.targetIndex) return `<<TARGET>>${author}`;
            return author;
        }).join(', ');
        
        // Match details
        const entityVal = state.profile.affiliation || 'Aga Khan University';
        
        return {
            'S. No.': idx + 1,
            'Entity': r.affiliations?.[0] || entityVal,
            'Author(s)': formattedAuthors,
            'Publication Title': r.title,
            'Journal': r.journal,
            'Month': r.month || 'Dec',
            'Year': parseInt(r.year) || 2026,
            'Primary/Secondary Authorship': r.role,
            'Impact Factor': 'N/A', // Estimator placeholder
            'URL': r.url,
            'DOI': r.doi,
            'Source(s)': r.sources,
            'PMID/PMCID': r.pmid || '',
            'Remarks': r.type || 'Article',
            'VerificationStatus': r.verificationStatus,
            'VerificationNotes': r.verificationNotes
        };
    });

    // Create sheets
    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Research Output');
    
    // Sort rows and write
    const safeAuthorName = state.profile.name.replace(/[^a-zA-Z0-9]/g, '_');
    XLSX.writeFile(wb, `${safeAuthorName}_publications.xlsx`);
}

// --- ERROR BANNERS ---
function showError(msg) {
    els.errorMsg.textContent = msg;
    els.errorMsg.classList.remove('hidden');
}

function hideError() {
    els.errorMsg.classList.add('hidden');
}
