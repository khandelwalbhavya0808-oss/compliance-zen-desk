/**
 * Sample contract documents for the demonstration organisation.
 *
 * These are written the way the employment contracts of a mid-size European
 * employer actually read — numbered clauses in the local drafting convention,
 * with the ordinary mix of compensation, hours, leave, probation, termination
 * and boilerplate. They are put through the same extraction and clause
 * classification pipeline as an uploaded file; nothing about the demo takes a
 * shortcut past it.
 *
 * They are illustrative sample documents, not real employment contracts, and
 * every record created from them is flagged `is_demo` in the database.
 */

export interface ContractTemplateInput {
  employeeName: string;
  jobTitle: string;
  entityName: string;
  startDate: string;
  weeklyHours: number;
  annualSalary: string;
  noticePeriod: string;
}

export function germanContract(input: ContractTemplateInput): string {
  return `ANSTELLUNGSVERTRAG / EMPLOYMENT CONTRACT

§ 1 Parties
This employment contract is concluded between ${input.entityName}, having its registered office in Berlin (the "Company"), and ${input.employeeName} (the "Employee").

§ 2 Position and Duties
The Employee is engaged as ${input.jobTitle}. The Employee reports to the head of their department and carries out the duties reasonably assigned to that position. The Employee's place of work is the Company's Berlin office, with the possibility of mobile working in agreement with the manager.

§ 3 Commencement and Probationary Period
Employment commences on ${input.startDate} for an indefinite term. The first six (6) months of employment constitute a probationary period, during which either party may terminate this agreement with two weeks' notice.

§ 4 Working Hours
The regular weekly working time is ${input.weeklyHours} hours, distributed from Monday to Friday. The Employee is expected to manage their own working hours in agreement with their manager. Overtime is compensated in accordance with the applicable company policy.

§ 5 Remuneration
The Employee receives a gross annual salary of ${input.annualSalary}, payable in twelve equal monthly instalments at the end of each calendar month. Any bonus is discretionary and does not create an entitlement for subsequent years.

§ 6 Holiday Entitlement
The Employee is entitled to thirty (30) working days of paid annual leave per calendar year, in addition to public holidays applicable at the place of work. Holiday is taken in agreement with the manager and having regard to operational requirements.

§ 7 Continued Remuneration in Case of Illness
In the event of incapacity for work due to illness the Employee receives continued remuneration in accordance with the statutory provisions. The Employee shall notify the Company without delay and submit a medical certificate from the fourth day of absence.

§ 8 Notice of Termination
After the probationary period, either party may terminate this agreement by giving ${input.noticePeriod} to the end of a calendar month, subject to the statutory notice periods applying in favour of the Employee. The right to terminate for good cause remains unaffected.

§ 9 Confidentiality
The Employee shall treat as confidential all business and trade secrets of the Company that become known in the course of the employment relationship. This obligation continues after the end of the employment relationship.

§ 10 Data Protection
The Company processes the Employee's personal data for the purposes of the employment relationship in accordance with the GDPR and the Federal Data Protection Act. Details are set out in the employee data protection notice.

§ 11 Governing Law and Final Provisions
This agreement is governed by the laws of the Federal Republic of Germany. Amendments must be made in writing. Should individual provisions be invalid, the validity of the remaining provisions is unaffected.`;
}

export function spanishContract(input: ContractTemplateInput): string {
  return `CONTRATO DE TRABAJO / EMPLOYMENT CONTRACT

Clause 1 — Parties
This contract is entered into between ${input.entityName}, with registered office in Madrid (the "Company"), and ${input.employeeName} (the "Employee").

Clause 2 — Position
The Employee is engaged as ${input.jobTitle} within the professional group established by the applicable collective agreement, and shall perform the duties inherent to that position.

Clause 3 — Duration and Probationary Period
The contract is of indefinite duration and takes effect on ${input.startDate}. A probationary period of two (2) months applies, in accordance with the applicable convenio colectivo.

Clause 4 — Working Time
The ordinary working day is ${input.weeklyHours} hours per week, distributed from Monday to Friday. Working time is recorded daily in the Company's registro horario in accordance with Article 34.9 of the Workers' Statute.

Clause 5 — Remuneration
The Employee receives a gross annual salary of ${input.annualSalary}, payable in twelve monthly instalments. The salary structure follows the applicable collective agreement.

Clause 6 — Annual Leave
The Employee is entitled to twenty-three (23) working days of paid annual leave per calendar year, taken by agreement with the Company.

Clause 7 — Temporary Incapacity
In the event of temporary incapacity the provisions of the General Social Security Act and the applicable collective agreement apply. The Employee shall submit the corresponding medical documentation within three days.

Clause 8 — Notice of Termination
Either party shall give ${input.noticePeriod} written notice of termination. Failure to give notice entitles the other party to compensation equal to the salary corresponding to the notice not given.

Clause 9 — Remote Work
Where the Employee works remotely, the Company shall reimburse reasonable expenses in accordance with the Company's Remote Work Policy as amended from time to time. The Employee shall maintain a suitable working environment and comply with the Company's health and safety guidance.

Clause 10 — Confidentiality
The Employee undertakes to maintain the confidentiality of all information relating to the Company's business, clients and technology, both during and after the employment relationship.

Clause 11 — Data Protection
Personal data is processed in accordance with Regulation (EU) 2016/679 and Organic Law 3/2018 for the purposes of managing the employment relationship.

Clause 12 — Applicable Law
This contract is governed by Spanish employment legislation and by the applicable convenio colectivo. The parties submit to the labour courts of Madrid.`;
}

export function dutchContract(input: ContractTemplateInput & { termMonths: number }): string {
  return `ARBEIDSOVEREENKOMST / EMPLOYMENT AGREEMENT

Article 1 — Parties
The undersigned, ${input.entityName}, established in Amsterdam (the "Employer"), and ${input.employeeName} (the "Employee"), agree as follows.

Article 2 — Position and Commencement
The Employee enters the service of the Employer as ${input.jobTitle} with effect from ${input.startDate}. The agreement is entered into for a fixed term of ${input.termMonths} months and ends by operation of law on expiry of that term.

Article 3 — Probationary Period
The first two (2) months of employment constitute a probationary period during which either party may terminate this agreement with immediate effect.

Article 4 — Working Hours
The working week comprises ${input.weeklyHours} hours. Working hours are recorded in the Employer's time-registration system in accordance with the Working Hours Act.

Article 5 — Salary
The Employee receives a gross annual salary of ${input.annualSalary}, including the statutory holiday allowance of 8%, payable in twelve monthly instalments.

Article 6 — Holidays
The Employee is entitled to twenty-five (25) days of paid holiday per full calendar year, on a pro rata basis for part years.

Article 7 — Illness
In the event of illness the Employer continues to pay 100% of salary during the first year of incapacity and 70% during the second, in accordance with Book 7 of the Civil Code.

Article 8 — Notice of Termination
Interim termination is possible with ${input.noticePeriod} written notice, subject to the statutory notice periods.

Article 9 — Confidentiality
The Employee shall observe strict confidentiality regarding all matters concerning the Employer of which the Employee has knowledge and of which the confidential nature is apparent.

Article 10 — Personal Data
The Employer processes personal data in accordance with the General Data Protection Regulation for the purpose of performing this agreement.

Article 11 — Applicable Law
Dutch law applies to this agreement. Disputes are submitted to the competent court in Amsterdam.`;
}

export function irishContract(input: ContractTemplateInput): string {
  return `CONTRACT OF EMPLOYMENT

1. Parties
This contract is made between ${input.entityName}, having its registered office in Dublin (the "Company"), and ${input.employeeName} (the "Employee").

2. Commencement and Position
Employment commences on ${input.startDate} in the position of ${input.jobTitle}. The Employee's continuous service begins on that date.

3. Probation
The first six (6) months of employment are probationary. The Company may extend the probationary period by up to three months where appropriate.

4. Place of Work
The Employee's normal place of work is the Company's Dublin office. The Employee may work remotely in accordance with the Company's hybrid working arrangements.

5. Hours of Work
Normal working hours are ${input.weeklyHours} hours per week, Monday to Friday. Records of working time are maintained by the Company in accordance with the Organisation of Working Time Act.

6. Remuneration
The Employee is paid a gross annual salary of ${input.annualSalary}, payable monthly in arrears by credit transfer.

7. Pension
The Employee is eligible to join the Company's occupational pension scheme, subject to the rules of the scheme as amended from time to time.

8. Annual Leave
The Employee is entitled to twenty-four (24) days of paid annual leave per leave year, in addition to public holidays.

9. Notice
Either party may terminate the employment by giving ${input.noticePeriod} written notice, subject to the Employee's statutory entitlements under the Minimum Notice and Terms of Employment Acts.

10. Confidentiality
The Employee shall not, during or after employment, disclose confidential information relating to the Company, its clients or its business.

11. Data Protection
The Company processes the Employee's personal data in accordance with the General Data Protection Regulation and the Data Protection Act 2018.

12. Sick Leave
The Employee is entitled to five (5) days of statutory sick pay in each calendar year, subject to certification. Any additional discretionary sick pay is at the absolute discretion of the Company.

13. Governing Law
This contract is governed by the laws of Ireland and the parties submit to the jurisdiction of the Irish courts.`;
}

export function frenchContract(input: ContractTemplateInput): string {
  return `CONTRAT DE TRAVAIL À DURÉE INDÉTERMINÉE

Article 1 — Parties
Entre ${input.entityName}, dont le siège social est à Paris (la "Société"), et ${input.employeeName} (le "Salarié"), il est convenu ce qui suit.

Article 2 — Fonctions
Le Salarié est engagé en qualité de ${input.jobTitle}. Le Salarié exerce ses fonctions sous l'autorité de son responsable hiérarchique.

Article 3 — Date d'effet et période d'essai
Le contrat prend effet le ${input.startDate}. Il comporte une période d'essai de trois (3) mois, renouvelable une fois par accord écrit des parties.

Article 4 — Durée du travail
La durée du travail est fixée à ${input.weeklyHours} heures par semaine. Les heures de travail sont enregistrées conformément aux dispositions du Code du travail.

Article 5 — Remuneration
The Employee receives an annual gross salary of ${input.annualSalary} paid in twelve monthly instalments. The salary is reviewed annually in accordance with the applicable convention collective.

Article 6 — Congés payés
Le Salarié bénéficie de vingt-cinq (25) jours ouvrés de congés payés par année complète de travail.

Article 7 — Prévoyance et mutuelle
Le Salarié bénéficie du régime de prévoyance et de la mutuelle d'entreprise dans les conditions prévues par les accords en vigueur.

Article 8 — Préavis
En cas de rupture du contrat, un préavis de ${input.noticePeriod} devra être respecté, sauf faute grave ou lourde.

Article 9 — Confidentialité
Le Salarié s'engage à observer la plus stricte confidentialité concernant les informations dont il aurait connaissance dans l'exercice de ses fonctions.

Article 10 — Protection des données
Les données personnelles du Salarié sont traitées conformément au Règlement général sur la protection des données.

Article 11 — Droit applicable
Le présent contrat est régi par le droit français et par la convention collective applicable.`;
}

export function genericContract(
  input: ContractTemplateInput & { country: string; city: string; leaveDays: number },
): string {
  return `CONTRACT OF EMPLOYMENT

1. Parties
This agreement is made between ${input.entityName}, having its registered office in ${input.city} (the "Company"), and ${input.employeeName} (the "Employee").

2. Position and Start Date
The Employee is engaged as ${input.jobTitle} with effect from ${input.startDate}. The appointment is on a permanent basis subject to the terms set out below.

3. Probationary Period
The first six (6) months of employment constitute a probationary period during which either party may terminate on two weeks' written notice.

4. Hours of Work
The Employee's normal working week is ${input.weeklyHours} hours. Working time is recorded in the Company's time-registration system in accordance with local law.

5. Remuneration
The Employee receives a gross annual salary of ${input.annualSalary}, payable in twelve monthly instalments.

6. Annual Leave
The Employee is entitled to ${input.leaveDays} days of paid annual leave per calendar year in addition to public holidays.

7. Sickness Absence
In the event of sickness absence the Employee is entitled to the statutory sick pay applicable in ${input.country}, subject to notification and certification requirements.

8. Notice of Termination
Either party may terminate this agreement by giving ${input.noticePeriod} written notice, subject to any longer statutory period applying in favour of the Employee.

9. Confidentiality
The Employee shall not disclose confidential information concerning the Company, its clients or its business, during employment or afterwards.

10. Data Protection
Personal data is processed in accordance with the General Data Protection Regulation for the purposes of the employment relationship.

11. Governing Law
This agreement is governed by the laws of ${input.country}.`;
}
