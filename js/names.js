// Word lists for mask.js. All lowercase, without accents (mask.js strips accents before
// comparing, so "zoe" also matches "Zoë"). Written by hand from the common first names in
// Belgium, the Netherlands and English-speaking countries; extend freely.

const set = (s) => new Set(s.trim().split(/\s+/));

/** Common first names: masked wherever they appear (see COLLIDING for the exceptions). */
export const FIRST_NAMES = set(`
aaron abdel abdelkader abdellah abderrahim abdul abdullah abel abigail adam adele adem adil adrian adriaan adrien
agnes ahmed ahmet aicha aiden aisha alain alan albert alberto alec alejandro aleksandra alex alexa alexander
alexandra alexandre alexia alexis alfons alfred ali alice alicia alina aline alisha alissa alix amal amanda
amelia amelie amin amina amir amira amy ana anais andre andrea andreas andrei andrew andy ane angela
angelique angelo anika anissa anita anja ann anna annabel annabelle anne anneke anneleen annelies annemarie
annemie annette annick annie anouk anouar anthony antoine anton antonio arjen arne arno arnaud arnold arthur
astrid audrey aurelie axel ayoub aya ayla aymane aysel baptiste barbara barry bart bas bastiaan bastien
beatrice beatrijs beau becky ben benjamin benoit bernard bert bertrand betty bianca bilal bjorn bob bobby
boris bram brandon brecht brenda brent brian bridget britt brittany bruno bryan caitlin camille carla carlo
carlos carmen carolien caroline carolyn casper cathy catherine cecile cedric celine charles charlie charlotte
chantal chiara chloe chris christel christian christiaan christina christine christophe christopher
cindy claire clara claudia claude cleo colin conny corine cornelis cynthia daan daisy dalia damien dana daniel
daniela danielle danny dave david dean debbie debora delphine dennis derek diana diane dick didier diego
dieter dimitri dina dirk dominique donna doris dorien dries duncan dylan ebru edith eduard edward eef eileen
elena eleonora eli elias elien elif elina elisa elisabeth eline elise eliza elizabeth ella elle ellen elliot
elodie els elsa elke emiel emile emilia emilie emily emma emmanuel enzo eric erik erika ernest esmee esra
esther ethan eugene eva evelien evelyn evi ewout fabian fabienne fadoua farah fatima fatma febe felix femke
ferdinand fien filip finn fiona flor flora florian floris francesca francine francis francisco
franck franky frans freddy frederic frederik freek freya frieda gaelle gaston geert georges george 
gerard gerda gert gerrit gertrude gianni gil gilbert gill gilles gina gino gisele glenn gloria godfried gonzalo
greet greta griet guido guillaume gunther gust gustaaf gwen gwendolyn hamid hamza hanna hannah hanne hannelore
hans harm harold harry hassan hatice hayat hector heidi helen helena helene hendrik henk henri henry herman
hilde hugo ibrahim ida ilias ilse imane imke inge ingrid ines inez irene isa isaac isabel isabella isabelle
ismail ivan ivo jaak jacob jacqueline jacques jade jamal james jamie jan jana jane janet janine janne jannes
jari jarne jasmine jasper jean jeanne jeannine jef jeff jelle jennifer jens jente jeremy jeroen jesse jessica
jessie jill jim jimmy jo joachim joan joanna jochen jody joe joelle joey johan johanna john johnny jolien
jonas jonathan joost joran jordi jorge jorn joris jose josephine josh joshua josse josien joyce
judith julia julian juliana julie julien juliette jurgen justin kaat kai karel karen karim karin karina kate
katie katja katrien kaylee kees kelly ken kenneth kenzo kerem kevin khadija kim kimberly kirsten klaas koen
kris kristel kristof kurt kyra lana lara larissa lars laura laure lauren laurens laurent lea leen lena lennert
leo leon leonard leonie levi lewis lien lieve lies lieselot lina linda lindsay lisa lise lisette liv liza lode
lore lorenzo lotte lou louis louise luc luca lucas lucia lucy ludo luka lukas luna lynn maaike maarten maartje
madeleine mae magali magda maite manon manuel marc marcel marco marcus margaux margot maria mariah marie mariam
marianne mariet marijke marijn marina mario marion marjolein marleen marloes marlon martha martin martine marvin
maryam mathias mathieu mathilde matteo matthew matthias maud maureen maurice max maxime maxim megan mehmet
melanie melissa merel michael michel michele michelle miet mieke mien miguel mila miles mila miranda
mirjam mohamed mohammed monica monique morgan muhammad myriam nadia nadine nancy naomi natalie natasha nathalie
nathan nele nicholas nick nicky nico nicolas nicole niels nina noa noah noemi nora norbert noud olaf olga oliver
olivia olivier omar oscar otto paola pascal pascale patricia patrick paul paula pauline pedro peggy peter
petra philip philippe pierre piet pieter pim quentin rachel rafael rani raoul raphael rayan rebecca reinout
remco remi rene renee rhea ricardo richard rick rik rita robbe robert roberto robin rodrigo roel roger roland
romy ronald ronny rosa rosalie roxanne ruben rudi ruth ryan sabine sabrina sacha safae saida salma sam samantha
samir samuel sandra sandro sandy sanne sara sarah saskia sebastian sebastiaan sem senne seppe serge sergio
shana shannon sharon sheila sien silke simon simone sofia sofie sophie stan stef stefan steffi stephanie
stephan steven stijn sven sylvia tamara tania tanja tara ted teun thibault thijs thomas tibo tijl tim timo tina
tine tobias tom tommy toon tristan tuur valerie vanessa vera veerle victor vince vincent virginie
walter warre wendy werner wesley wiebe wietse wim wout wouter xander yana yannick yara yasmine yassin yolanda
youssef yves zakaria zeynep zoe zohra
an bo lot mark ben wil will rob roos iris fleur noor sterre lief ward pier may june april august summer joy
hope faith grace rose lily ivy robin jack frank rich guy bill pat art sky storm amber ruby pearl ginger
dawn angel said drew chase mason sue nick dean
`);

/**
 * Names that are also ordinary words (Dutch "ben", "wil", "lot", "roos"; English "will",
 * "may", "hope"...). Masked only when capitalised and not the first word of a sentence.
 */
export const COLLIDING = set(`
an bo lot mark ben wil will rob roos iris fleur noor sterre lief ward pier may june april august summer joy
hope faith grace rose lily ivy robin jack frank rich guy bill pat art sky storm amber ruby pearl ginger
dawn angel said drew chase mason sue nick dean jade max oscar daisy gust lies flor bas olive hazel
ken elke lieve toon bob els fien miles harm lore sandy gill dick jean
`);

/** Never masked: Christmas figures and words that would otherwise look like names. */
export const NEVER_MASK = set(`
rudolph rudolf santa kerstman sinterklaas sint klaus claus jezus jesus maria mary jozef joseph noel eve carol
gabriel dasher dancer prancer vixen comet cupid donner blitzen frosty grinch scrooge melchior caspar balthasar
mariah may june april august filip mathilde elisabeth elizabeth olaf elsa nicholas nicolaas
elvis kylie adele madonna shakira beyonce rihanna cher
`);

/** Never masked as a whole ("first last", lowercase, no accents): Christmas-song artists
 * and characters that quizzes ask about. */
export const FAMOUS = new Set([...set(`
mariah_carey michael_buble george_michael bing_crosby frank_sinatra dean_martin nat_king_cole john_lennon
paul_mccartney elton_john ariana_grande justin_bieber bob_geldof chris_rea brenda_lee bobby_helms
andy_williams whitney_houston celine_dion kelly_clarkson taylor_swift ed_sheeran michael_jackson
macaulay_culkin kevin_mccallister ebenezer_scrooge tiny_tim jack_skellington charles_dickens john_mcclane
bruce_willis hugh_grant jim_carrey will_ferrell tim_allen
`)].map((s) => s.replace(/_/g, ' ')));
